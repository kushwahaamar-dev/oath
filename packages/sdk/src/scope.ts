import { PublicKey } from "@solana/web3.js";

import { MAX_DOMAIN_LEN, MAX_MERKLE_PROOF_LEN } from "./constants.js";
import { DomainMerkleTree } from "./merkle.js";
import type {
  ActionIntent,
  OathAccountView,
  ScopeCheckResult,
} from "./types.js";

const U64_MAX = 2n ** 64n - 1n;

/**
 * The program's scope check, run locally. It saves a failed transaction and
 * gives a readable reason. The program decides. For a sub-oath, `chain` is
 * every oath above it, from `fetchChain`.
 */
export function verifyActionScope(
  oath: OathAccountView,
  intent: ActionIntent,
  nowUnixSec: number = Math.floor(Date.now() / 1000),
  chain: readonly OathAccountView[] = [],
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

  let recipient: PublicKey;
  try {
    recipient = new PublicKey(intent.recipient);
  } catch {
    return {
      allowed: false,
      code: "RecipientNotAllowed",
      reason: "Invalid recipient public key.",
    };
  }
  if (!oath.allowedRecipients.some((r) => r.equals(recipient))) {
    return {
      allowed: false,
      code: "RecipientNotAllowed",
      reason: `Recipient ${recipient.toBase58()} is not on the oath's list.`,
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
  if (newSpent > U64_MAX) {
    return {
      allowed: false,
      code: "MathOverflow",
      reason: `Cumulative spend ${newSpent} does not fit in 64 bits.`,
    };
  }
  if (newSpent > oath.spendCap) {
    return {
      allowed: false,
      code: "SpendCapExceeded",
      reason: `Cumulative spend ${newSpent} exceeds spend cap ${oath.spendCap}.`,
    };
  }

  if (Buffer.byteLength(intent.domain ?? "") > MAX_DOMAIN_LEN) {
    return {
      allowed: false,
      code: "DomainTooLong",
      reason: `Domain is longer than ${MAX_DOMAIN_LEN} bytes.`,
    };
  }
  if ((intent.merkleProof?.length ?? 0) > MAX_MERKLE_PROOF_LEN) {
    return {
      allowed: false,
      code: "MerkleProofTooDeep",
      reason: `Merkle proof has more than ${MAX_MERKLE_PROOF_LEN} steps.`,
    };
  }
  if (
    oath.allowedDomainsHash.some((byte) => byte !== 0) &&
    !(
      intent.domain &&
      DomainMerkleTree.verify(
        intent.domain,
        intent.merkleProof ?? [],
        oath.allowedDomainsHash,
      )
    )
  ) {
    return {
      allowed: false,
      code: "InvalidDomainProof",
      reason: intent.domain
        ? `Website ${intent.domain} is not proven to be on the oath's list.`
        : "This oath limits websites, so the action must name one.",
    };
  }

  const ended = chain.some(
    (above) => above.status !== "Active" || nowUnixSec >= above.expiry,
  );
  if (ended || (chain.at(-1) ?? oath).parent) {
    return {
      allowed: false,
      code: "ParentOathInactive",
      reason: "An oath above this one has ended, or was not checked.",
    };
  }

  return {
    allowed: true,
    remainingBudgetAfter: oath.spendCap - newSpent,
  };
}
