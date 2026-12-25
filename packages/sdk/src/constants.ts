import { PublicKey } from "@solana/web3.js";

export const DEFAULT_PROGRAM_ID = new PublicKey(
  "2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy",
);

export const OATH_SEED = Buffer.from("oath");
export const VAULT_SEED = Buffer.from("vault");
export const CONFIG_SEED = Buffer.from("config");
export const AGENT_SEED = Buffer.from("agent");
export const RECEIPT_SEED = Buffer.from("receipt");

export const DOMAIN_LEAF_PREFIX = Buffer.from("oath:domain:");
export const SLASH_DOMAIN = Buffer.from("oath:slash:v2");

export const MAX_ALLOWED_ACTION_TYPES = 8;
export const MAX_ALLOWED_RECIPIENTS = 16;
export const MAX_DELEGATION_DEPTH = 3;
export const MAX_MERKLE_PROOF_LEN = 16;
export const MAX_PURPOSE_URI_LEN = 128;
export const MAX_DOMAIN_LEN = 253;

/** After expiry the judge has this long to rule. Then the stake goes back. */
export const CLAIM_WINDOW_SECS = 24 * 60 * 60;

/** No oath can end later than this many seconds from now. */
export const MAX_OATH_SECS = 366 * 24 * 60 * 60;
