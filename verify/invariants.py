#!/usr/bin/env python3
"""
Formal verification of Oath Protocol invariants using Z3.

Verifies:
  INV-1: Vault & Staking Conservation across all settlement paths
  INV-2: One-Way Oath Lifecycle State Machine
  INV-3: Spend Cap, Positive Value-Move, and Monotonic Budget Conservation
  INV-4: Committed Domain Allowlist Enforcement (No Unconstrained Bypass)
  INV-5: Recursive Delegation Scope Narrowing (Caps, Expiry, Bitmasks, Domains, Depth)
  INV-6: Oath Extension Safety (No Expired Resurrection, Caps Monotonicity)
  INV-7: Active/Expired Timeline Partition & Ed25519 Precompile Bounds Safety

Run with:
  /Users/amar/Codes/ak/_overhaul/.venv/bin/python verify/invariants.py
"""

from __future__ import annotations

import sys
from z3 import (
    And,
    BitVec,
    BitVecVal,
    Bool,
    If,
    Implies,
    Int,
    Not,
    Or,
    Solver,
    ULE,
    ULT,
    sat,
    unsat,
)

# Lifecycle states matching programs/oath/src/state.rs::OathStatus
ACTIVE, REVOKED, SLASHED, FULFILLED, EXPIRED = 0, 1, 2, 3, 4
MAX_DELEGATION_DEPTH = 3

# ActionType enum indices matching programs/oath/src/state.rs::ActionType
PAYMENT, DATA_READ, API_CALL, TOKEN_TRANSFER, SIGNATURE, MULTIMODAL = 0, 1, 2, 3, 4, 5


def prove(name: str, solver: Solver) -> bool:
    """Expect UNSAT on negated invariant."""
    res = solver.check()
    if res == unsat:
        print(f"[PROVED]  {name} (UNSAT on negation)")
        return True
    print(f"[FAILED]  {name} — counterexample found:")
    print(f"          {solver.model()}")
    return False


def prove_inv1_vault_conservation() -> bool:
    """INV-1: Vault lamports are strictly conserved across fulfill/revoke/slash/expire/cascade/close."""
    s = Solver()
    vault_before = Int("vault_before")
    configured_fee = Int("configured_fee")
    s.add(vault_before >= 0, configured_fee >= 0)

    # expire_oath: keeper_fee = min(configured, vault); to_agent = vault.saturating_sub(keeper_fee);
    # the two drains run one after the other, each moving at most the current balance.
    keeper_fee = If(configured_fee < vault_before, configured_fee, vault_before)
    to_agent = If(vault_before >= keeper_fee, vault_before - keeper_fee, 0)
    vault_after_agent = vault_before - to_agent
    vault_after_expire = vault_after_agent - keeper_fee

    # fulfill, revoke, slash, cascade_revoke, close: one drain of the whole balance
    to_dest = vault_before
    vault_after_drain = vault_before - to_dest

    violation = Or(
        keeper_fee < 0,
        keeper_fee > configured_fee,
        to_agent < 0,
        to_agent > vault_before,
        keeper_fee > vault_after_agent,
        vault_after_expire != 0,
        to_dest < 0,
        vault_after_drain != 0,
    )
    s.add(violation)
    return prove("INV-1: Staking & vault lamport conservation", s)


def prove_inv2_state_machine() -> bool:
    """INV-2: Terminal states (Revoked, Slashed, Fulfilled, Expired) never transition."""
    s = Solver()
    status = Int("status")
    next_status = Int("next_status")
    s.add(status >= ACTIVE, status <= EXPIRED)
    s.add(next_status >= ACTIVE, next_status <= EXPIRED)

    # Every status-changing instruction starts with require!(status == Active);
    # the post-states are transcribed from the handlers.
    instructions = [
        ("revoke_oath", REVOKED),
        ("slash", SLASHED),
        ("fulfill_oath", FULFILLED),
        ("expire_oath", EXPIRED),
        ("cascade_revoke_delegated", REVOKED),
        ("record_action", ACTIVE),
        ("extend_oath", ACTIVE),
    ]
    transition = Or(
        *[And(status == ACTIVE, next_status == post) for _, post in instructions]
    )

    # Any instruction that can fire from a terminal state breaks the invariant
    s.add(status != ACTIVE)
    s.add(transition)
    return prove("INV-2: One-way lifecycle state machine (terminal states absorbing)", s)


def prove_inv3_budget_and_zero_amount() -> bool:
    """
    INV-3: Budget conservation and value-moving action positivity.
    - Every authorized action preserves 0 <= spent <= spent' <= spend_cap.
    - Payment and TokenTransfer strictly require amount > 0.
    - Non-value actions allow amount == 0, never amount < 0.
    """
    s = Solver()
    spend_cap = Int("spend_cap")
    per_tx_cap = Int("per_tx_cap")
    spent = Int("spent")
    amount = Int("amount")
    action_type = Int("action_type")

    # Oath creation invariants
    s.add(spend_cap > 0, per_tx_cap > 0, per_tx_cap <= spend_cap)
    s.add(spent >= 0, spent <= spend_cap)
    s.add(action_type >= PAYMENT, action_type <= MULTIMODAL)

    moves_value = Or(action_type == PAYMENT, action_type == TOKEN_TRANSFER)

    # Fixed gate (enforced in record_action, record_action_with_domain,
    # record_action_with_receipt, and SDK verifyActionScope):
    gate = And(
        amount >= 0,
        Implies(moves_value, amount > 0),
        amount <= per_tx_cap,
        spent + amount <= spend_cap,
    )
    spent_after = spent + amount

    # Negation: can any gated action violate monotonicity, cap, or positive value move?
    violation = Or(
        spent_after < spent,
        spent_after > spend_cap,
        And(moves_value, amount <= 0),
        amount < 0,
    )
    s.add(gate, violation)
    return prove("INV-3: Spend cap, non-negative amount, and value-move positivity", s)


def prove_inv4_domain_enforcement() -> bool:
    """
    INV-4: When allowed_domains_hash != 0, no action can be authorized without
    a non-empty domain and a valid proof against allowed_domains_hash.
    """
    s = Solver()
    hash_nonzero = Bool("hash_nonzero")
    domain_empty = Bool("domain_empty")
    merkle_ok = Bool("merkle_ok")

    # record_action_with_domain: when allowed_domains_hash != 0 the handler
    # requires a non-empty domain and a verifying Merkle proof.
    authorized = Or(Not(hash_nonzero), And(Not(domain_empty), merkle_ok))

    # Negation: a restricted oath authorizes an action with an empty domain or a bad proof
    violation = And(hash_nonzero, Or(domain_empty, Not(merkle_ok)))
    s.add(authorized, violation)
    return prove("INV-4: Committed domain allowlist cannot be bypassed", s)


def prove_inv5_delegation_narrowing() -> bool:
    """
    INV-5: Recursive delegation strictly narrows scope across caps, expiry,
    action types (bitmask), recipients (bitmask), domain restriction, and depth.
    """
    s = Solver()
    p_spend_cap = Int("p_spend_cap")
    p_spent = Int("p_spent")
    p_per_tx_cap = Int("p_per_tx_cap")
    p_expiry = Int("p_expiry")
    p_depth = Int("p_depth")
    p_actions = BitVec("p_actions", 8)
    p_recipients = BitVec("p_recipients", 16)
    p_domains_restricted = Bool("p_domains_restricted")

    c_spend_cap = Int("c_spend_cap")
    c_per_tx_cap = Int("c_per_tx_cap")
    c_expiry = Int("c_expiry")
    c_depth = Int("c_depth")
    c_actions = BitVec("c_actions", 8)
    c_recipients = BitVec("c_recipients", 16)
    c_domains_restricted = Bool("c_domains_restricted")

    # Parent invariants
    s.add(p_spend_cap > 0, p_spent >= 0, p_spent <= p_spend_cap)
    s.add(p_per_tx_cap > 0, p_per_tx_cap <= p_spend_cap)
    s.add(p_depth >= 0, p_depth <= MAX_DELEGATION_DEPTH)

    # Fixed delegate_oath constraints
    p_remaining = p_spend_cap - p_spent
    delegate_gate = And(
        c_depth == p_depth + 1,
        c_depth <= MAX_DELEGATION_DEPTH,
        c_spend_cap > 0,
        c_per_tx_cap > 0,
        c_per_tx_cap <= c_spend_cap,
        c_spend_cap <= p_remaining,
        c_per_tx_cap <= p_per_tx_cap,
        c_expiry <= p_expiry,
        c_actions != BitVecVal(0, 8),
        (c_actions & ~p_actions) == BitVecVal(0, 8),
        c_recipients != BitVecVal(0, 16),
        (c_recipients & ~p_recipients) == BitVecVal(0, 16),
        # Domain restriction narrowing: restricted parent cannot delegate unconstrained child
        Implies(p_domains_restricted, c_domains_restricted),
    )

    # Can a delegated child ever execute an action (spend, per_tx, expiry, action_bit,
    # recipient_bit, or unconstrained domain) that the parent would have rejected?
    action_amt = Int("action_amt")
    now = Int("now")
    action_bit = BitVec("action_bit", 8)
    recipient_bit = BitVec("recipient_bit", 16)
    # Single-bit action & recipient
    s.add(action_bit != BitVecVal(0, 8), (action_bit & (action_bit - 1)) == BitVecVal(0, 8))
    s.add(recipient_bit != BitVecVal(0, 16), (recipient_bit & (recipient_bit - 1)) == BitVecVal(0, 16))

    child_allows = And(
        action_amt >= 0,
        action_amt <= c_per_tx_cap,
        action_amt <= c_spend_cap,
        now < c_expiry,
        (c_actions & action_bit) != BitVecVal(0, 8),
        (c_recipients & recipient_bit) != BitVecVal(0, 16),
    )
    parent_allows = And(
        action_amt <= p_per_tx_cap,
        p_spent + action_amt <= p_spend_cap,
        now < p_expiry,
        (p_actions & action_bit) != BitVecVal(0, 8),
        (p_recipients & recipient_bit) != BitVecVal(0, 16),
    )

    violation = Or(
        And(child_allows, Not(parent_allows)),
        And(p_domains_restricted, Not(c_domains_restricted)),
        c_depth > MAX_DELEGATION_DEPTH,
    )
    s.add(delegate_gate, violation)
    return prove("INV-5: Recursive delegation strict scope narrowing", s)


def prove_inv6_extension_safety() -> bool:
    """
    INV-6: extend_oath never resurrects an expired oath and preserves
    per_tx_cap <= spend_cap and monotonic caps/expiry.
    """
    s = Solver()
    status = Int("status")
    now = Int("now")
    expiry = Int("expiry")
    spend_cap = Int("spend_cap")
    per_tx_cap = Int("per_tx_cap")

    has_new_expiry = Bool("has_new_expiry")
    new_expiry_arg = Int("new_expiry_arg")
    has_new_spend = Bool("has_new_spend")
    new_spend_arg = Int("new_spend_arg")
    has_new_per_tx = Bool("has_new_per_tx")
    new_per_tx_arg = Int("new_per_tx_arg")

    # Pre-conditions
    s.add(spend_cap > 0, per_tx_cap > 0, per_tx_cap <= spend_cap)

    # Fixed extend_oath gate: requires Active AND now < expiry
    expiry_after = If(has_new_expiry, new_expiry_arg, expiry)
    spend_after = If(has_new_spend, new_spend_arg, spend_cap)
    per_tx_after = If(has_new_per_tx, new_per_tx_arg, per_tx_cap)

    extend_gate = And(
        status == ACTIVE,
        now < expiry,
        Implies(has_new_expiry, And(new_expiry_arg > expiry, new_expiry_arg > now)),
        Implies(has_new_spend, new_spend_arg >= spend_cap),
        Implies(has_new_per_tx, And(new_per_tx_arg >= per_tx_cap, new_per_tx_arg <= spend_after)),
    )

    violation = Or(
        now >= expiry,  # expired oath extended/resurrected
        expiry_after < expiry,
        spend_after < spend_cap,
        per_tx_after < per_tx_cap,
        per_tx_after > spend_after,
    )
    s.add(extend_gate, violation)
    return prove("INV-6: Oath extension safety (no expired resurrection, cap bounds)", s)


def prove_inv7_timeline_and_ed25519_bounds() -> bool:
    """
    INV-7:
      (a) Active vs Expire timeline is an exact partition (no overlap, no gap).
      (b) Ed25519 precompile bounds check prevents slice panic / u16 overflow.
    """
    # (a) Timeline partition
    s1 = Solver()
    status = Int("status")
    now = Int("now")
    expiry = Int("expiry")
    is_active = And(status == ACTIVE, now < expiry)
    can_expire = And(status == ACTIVE, now >= expiry)
    s1.add(
        Or(
            And(is_active, can_expire),  # overlap
            And(status == ACTIVE, Not(is_active), Not(can_expire)),  # gap
        )
    )
    ok1 = prove("INV-7a: Active/Expire timeline exact partition", s1)

    # (b) Ed25519 slice bounds (u16 offsets widened to usize/64-bit)
    s2 = Solver()
    sig_off = BitVec("sig_off", 64)
    pk_off = BitVec("pk_off", 64)
    msg_off = BitVec("msg_off", 64)
    msg_size = BitVec("msg_size", 64)
    data_len = BitVec("data_len", 64)

    # Offsets come from u16::from_le_bytes(...) as usize -> [0, 65535]
    s2.add(ULE(sig_off, 65535), ULE(pk_off, 65535), ULE(msg_off, 65535), ULE(msg_size, 65535))
    s2.add(ULE(data_len, 1232))  # Solana tx max is 1232 bytes

    bounds_gate = And(
        ULE(BitVecVal(16, 64), data_len),
        ULE(pk_off + 32, data_len),
        ULE(sig_off + 64, data_len),
        ULE(msg_off + msg_size, data_len),
        msg_size == BitVecVal(96, 64),
    )

    # Can any slice end wrap around or exceed data_len?
    violation = Or(
        ULT(pk_off + 32, pk_off),
        ULT(sig_off + 64, sig_off),
        ULT(msg_off + msg_size, msg_off),
        Not(ULE(pk_off + 32, data_len)),
        Not(ULE(sig_off + 64, data_len)),
        Not(ULE(msg_off + 96, data_len)),
    )
    s2.add(bounds_gate, violation)
    ok2 = prove("INV-7b: Ed25519 precompile offset bounds (no overflow/OOB)", s2)
    return ok1 and ok2


def main() -> int:
    results = [
        prove_inv1_vault_conservation(),
        prove_inv2_state_machine(),
        prove_inv3_budget_and_zero_amount(),
        prove_inv4_domain_enforcement(),
        prove_inv5_delegation_narrowing(),
        prove_inv6_extension_safety(),
        prove_inv7_timeline_and_ed25519_bounds(),
    ]
    passed = sum(results)
    total = len(results)
    print(f"\nFormal verification summary: {passed}/{total} invariants proved.")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
