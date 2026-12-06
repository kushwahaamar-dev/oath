import { PublicKey } from "@solana/web3.js";

import { DomainMerkleTree } from "./merkle.js";
import type { ActionIntent, OathAccountView, ScopeCheckResult } from "./types.js";

function isZeroHash(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

/**
 * Deterministic local pre-flight scope verifier with identical semantics
 * to the on-chain `record_action` and `record_action_with_domain` checks.
 */
export function verifyActionScope(
  oath: OathAccountView,
  intent: ActionIntent,
  nowUnixSec: number = Math.floor(Date.now() / 1000),
): ScopeCheckResult {
  if (oath.status !== "Active") {
    return {
      allowed: false,
      code: "OathNotActive",
      reason: `Oath status is ${oath.status}, expected Active.`,
    };
  }

  if (nowUnixSec >= oath.expiry) {
    return {
      allowed: false,
      code: "OathExpired",
      reason: `Oath expired at ${new Date(oath.expiry * 1000).toISOString()}.`,
    };
  }

  if (intent.amount < 0n) {
    return {
      allowed: false,
      code: "ZeroAmount",
      reason: `Action amount must be non-negative, got ${intent.amount}.`,
    };
  }

  const movesValue =
    intent.actionType === "Payment" || intent.actionType === "TokenTransfer";
  if (movesValue && intent.amount <= 0n) {
    return {
      allowed: false,
      code: "ZeroAmount",
      reason: `${intent.actionType} requires a positive amount.`,
    };
  }

  if (!oath.allowedActionTypes.includes(intent.actionType)) {
    return {
      allowed: false,
      code: "UnauthorizedActionType",
      reason: `Action type ${intent.actionType} is not allowed by this oath.`,
    };
  }

  let recipientPk: PublicKey;
  try {
    recipientPk =
      typeof intent.recipient === "string"
        ? new PublicKey(intent.recipient)
        : intent.recipient;
  } catch {
    return {
      allowed: false,
      code: "RecipientNotAllowed",
      reason: "Invalid recipient public key.",
    };
  }

  const whitelisted = oath.allowedRecipients.some((r) => r.equals(recipientPk));
  if (!whitelisted) {
    return {
      allowed: false,
      code: "RecipientNotAllowed",
      reason: `Recipient ${recipientPk.toBase58()} is not in the oath whitelist.`,
    };
  }

  if (intent.amount > oath.perTxCap) {
    return {
      allowed: false,
      code: "PerTxCapExceeded",
      reason: `Amount ${intent.amount} exceeds per-tx cap ${oath.perTxCap}.`,
    };
  }

  const newSpent = oath.spent + intent.amount;
  if (newSpent > oath.spendCap) {
    return {
      allowed: false,
      code: "SpendCapExceeded",
      reason: `Cumulative spend ${newSpent} exceeds spend cap ${oath.spendCap}.`,
    };
  }

  if (!isZeroHash(oath.allowedDomainsHash)) {
    if (!intent.domain || intent.domain.trim().length === 0 || !intent.merkleProof) {
      return {
        allowed: false,
        code: "InvalidDomainProof",
        reason: "Domain and Merkle proof required when oath commits allowedDomainsHash.",
      };
    }
    const valid = DomainMerkleTree.verify(
      intent.domain,
      intent.merkleProof,
      oath.allowedDomainsHash,
    );
    if (!valid) {
      return {
        allowed: false,
        code: "InvalidDomainProof",
        reason: `Domain ${intent.domain} failed Merkle proof verification.`,
      };
    }
  }

  return {
    allowed: true,
    remainingBudgetAfter: oath.spendCap - newSpent,
  };
}
