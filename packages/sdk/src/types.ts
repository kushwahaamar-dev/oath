import type { PublicKey } from "@solana/web3.js";

import type { OathIdl } from "./idl.js";

/** What an oath can allow. `Delegate` lets the agent hire sub-agents. */
export const ACTION_TYPES = [
  "Payment",
  "DataRead",
  "ApiCall",
  "TokenTransfer",
  "Signature",
  "MultimodalInput",
  "Delegate",
] as const;

export type ActionType = (typeof ACTION_TYPES)[number];

export type OathStatus =
  "Active" | "Revoked" | "Slashed" | "Fulfilled" | "Expired";

/** Every error the program can return, taken from its interface. */
export type OathErrorCode = Capitalize<OathIdl["errors"][number]["name"]>;

/** What the user and the agent agree to. */
export interface OathTerms {
  purposeHash: Uint8Array;
  purposeUri: string;
  /** In the token's smallest unit. For USDC, one millionth of a dollar. */
  spendCap: bigint;
  perTxCap: bigint;
  stakeAmount: bigint;
  allowedActionTypes: ActionType[];
  allowedRecipients: PublicKey[];
  /** Merkle root of the allowed websites, or 32 zero bytes for no limit. */
  allowedDomainsHash: Uint8Array;
  /** Unix seconds. */
  expiry: number;
}

export interface OathAccountView extends OathTerms {
  oathPda: PublicKey;
  user: PublicKey;
  agent: PublicKey;
  oathId: bigint;
  spent: bigint;
  stakeVault: PublicKey;
  createdAt: number;
  status: OathStatus;
  actionCount: number;
  bump: number;
  vaultBump: number;
  /** Lamports of stake that whoever settles this oath after expiry earns. */
  keeperFee: bigint;
  /** The oath this one was carved out of, or null if a user signed it. */
  parent: PublicKey | null;
  /** How many oaths are above this one. */
  depth: number;
  /** How much of its unspent budget has gone back to its parent. */
  returned: bigint;
}

export interface ProtocolConfigView {
  pda: PublicKey;
  authority: PublicKey;
  oraclePubkey: PublicKey;
  keeperFeeLamports: bigint;
  minStakeLamports: bigint;
  paused: boolean;
  bump: number;
  /** Unix seconds. Every ruling names it. */
  initializedAt: number;
}

export interface AgentProfileView {
  pda: PublicKey;
  agent: PublicKey;
  authority: PublicKey;
  name: string;
  metadataUri: string;
  oathsCreated: bigint;
  oathsFulfilled: bigint;
  oathsSlashed: bigint;
  oathsRevoked: bigint;
  totalStakeLamports: bigint;
  totalSlashedLamports: bigint;
  totalActionsRecorded: bigint;
  registeredAt: number;
  bump: number;
}

/** The user's token account that an oath may spend from. */
export interface PurseView {
  address: PublicKey;
  owner: PublicKey;
  mint: PublicKey;
  balance: bigint;
  /** What the token program will still let this oath spend. */
  approved: bigint;
}

export interface ActionReceiptView {
  pda: PublicKey;
  oath: PublicKey;
  seq: number;
  actionType: ActionType;
  recipient: PublicKey;
  amount: bigint;
  domainHash: Uint8Array;
  recordedAt: number;
  bump: number;
}

export interface ActionIntent {
  actionType: ActionType;
  recipient: PublicKey | string;
  amount: bigint;
  domain?: string;
  merkleProof?: Uint8Array[];
}

export type ScopeCheckResult =
  | {
      allowed: true;
      remainingBudgetAfter: bigint;
    }
  | {
      allowed: false;
      code: OathErrorCode;
      reason: string;
    };
