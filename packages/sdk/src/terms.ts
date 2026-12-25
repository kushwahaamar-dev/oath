import { sha256 } from "@noble/hashes/sha2";
import type { PublicKey } from "@solana/web3.js";

import { DomainMerkleTree } from "./merkle.js";
import type { ActionType, OathTerms } from "./types.js";

/** "12.50" USDC as the whole number of millionths the chain uses. */
export function usdc(amount: string | number): bigint {
  if (typeof amount === "number" && amount * 1e6 > Number.MAX_SAFE_INTEGER) {
    throw new Error(`${amount} is too large for a number; pass it as a string`);
  }
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(amount));
  if (!match) throw new Error(`Not a USDC amount: ${amount}`);
  const value =
    BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
  if (value >= 2n ** 64n) throw new Error(`${amount} is too large for a u64`);
  return value;
}

/**
 * An oath's id is the time it is made, in milliseconds. The program refuses one
 * that is more than an hour off, so that no address is ever used twice.
 */
export const newOathId = (): bigint => BigInt(Date.now());

export interface OathTermsInput {
  /** Plain words. Only the hash goes on chain. */
  purpose: string;
  purposeUri?: string;
  recipients: PublicKey[];
  spendCap: bigint;
  perTxCap: bigint;
  stakeLamports: bigint;
  /** How long the oath lasts, or give `expiry` in unix seconds. */
  hours?: number;
  expiry?: number;
  actionTypes?: ActionType[];
  /** Websites the agent may deal with. Leave out for no website limit. */
  websites?: readonly string[];
}

/** The least an account can hold on Solana, so also the smallest stake. */
export const MIN_STAKE_LAMPORTS = 890_880n;

/** Turn readable terms into what the program stores. */
export function oathTerms(input: OathTermsInput): OathTerms {
  if (input.stakeLamports < MIN_STAKE_LAMPORTS) {
    throw new Error(
      `The stake must be at least ${MIN_STAKE_LAMPORTS} lamports`,
    );
  }
  const expiry =
    input.expiry ??
    (input.hours === undefined
      ? undefined
      : Math.floor(Date.now() / 1000 + input.hours * 3600));
  if (expiry === undefined) throw new Error("Give either hours or expiry");
  return {
    purposeHash: sha256(input.purpose),
    purposeUri: input.purposeUri ?? "",
    spendCap: input.spendCap,
    perTxCap: input.perTxCap,
    stakeAmount: input.stakeLamports,
    allowedActionTypes: input.actionTypes ?? ["Payment"],
    allowedRecipients: input.recipients,
    allowedDomainsHash: input.websites?.length
      ? new DomainMerkleTree(input.websites).root()
      : new Uint8Array(32),
    expiry,
  };
}
