# Security Policy

## Protocol Invariants

The Oath Solana program (`programs/oath`) enforces the following on-chain invariants:

1. **One-way lifecycle transitions.** `OathStatus::Active` may transition once to `Fulfilled`, `Revoked`, `Slashed`, or `Expired`. Terminal states never re-open.
2. **PDA-isolated stake escrow.** Agent collateral lives in a zero-data system-owned PDA (`["vault", oath_pda]`). Neither the agent nor the user can withdraw directly; funds move only through `fulfill_oath`, `revoke_oath`, `slash`, `expire_oath`, or `cascade_revoke_delegated`.
3. **Fail-closed scope gating.** `record_action`, `record_action_with_domain`, and `record_action_with_receipt` verify status, expiry, signer identity (`has_one = agent`), non-zero value for payments/transfers, action type allowlist, recipient allowlist, per-transaction cap, cumulative spend cap (`checked_add`), and committed domain set or SHA-256 sorted-pair Merkle inclusion proof.
4. **Domain-separated Merkle leaves.** Domain leaves are hashed as `sha256("oath:domain:" || lowercase(trim(domain)))` to prevent second-preimage attacks against internal nodes.
5. **Immutable action receipts.** `record_action_with_receipt` enforces `expected_seq == oath.action_count + 1` and initializes a unique `ActionReceipt` PDA (`["receipt", oath_pda, seq_le]`) for single-read CPI verification by downstream Solana programs.
6. **Cryptographic slash attestation.** `slash` introspects instruction index `0` via the Solana Instructions Sysvar, requiring an inline Ed25519 precompile verification signed by the trusted oracle (`ProtocolConfig.oracle_pubkey` or fallback `ORACLE_PUBKEY_BYTES`) over `oath_pda (32) || violation_tx_sig (64)`.
7. **Strict-subset recursive delegation & cascading kill-switch.** `delegate_oath` enforces `child.spend_cap <= parent.remaining_budget()`, `child.per_tx_cap <= parent.per_tx_cap`, `child.expiry <= parent.expiry`, `child.allowed_action_types ⊆ parent.allowed_action_types`, `child.allowed_recipients ⊆ parent.allowed_recipients`, and `depth <= MAX_DELEGATION_DEPTH (3)`. Once a parent oath is inactive or expired, anyone can invoke `cascade_revoke_delegated` to revoke active child sub-oaths immediately.
8. **Atomic reputation integrity.** Optional `AgentProfile` accounts passed to `create_oath`, `fulfill_oath`, `revoke_oath`, and `slash` are verified against `["agent", oath.agent]` PDA derivation before mutating reputation counters.
9. **Safe rent reclamation.** `close_oath` requires `oath.is_terminal()` and `stake_vault.lamports() == 0` before closing the `Oath` account to the user.

## Reporting a Vulnerability

If you discover a security vulnerability in the Oath Solana program, SDK, CLI, MCP server, keeper, or web client (scope enforcement bypass, staking/slashing flaw, PDA validation issue, or signature verification bug), do not open a public GitHub issue.

Send a report to `amar.kushwaha.dev@gmail.com` with:

- A description of the vulnerability and affected component.
- Minimal reproduction steps or a failing test case.
- Any suggested fix.

Reports are acknowledged within 72 hours.
