import type { PublicKey } from "@solana/web3.js";

export type ActionType =
  | "Payment"
  | "DataRead"
  | "ApiCall"
  | "TokenTransfer"
  | "Signature"
  | "MultimodalInput";

export type OathStatus =
  | "Active"
  | "Revoked"
  | "Slashed"
  | "Fulfilled"
  | "Expired";

export type OathErrorCode =
  | "UnauthorizedActionType"
  | "RecipientNotAllowed"
  | "PerTxCapExceeded"
  | "SpendCapExceeded"
  | "OathExpired"
  | "OathNotActive"
  | "OathNotExpired"
  | "ZeroStake"
  | "InvalidCaps"
  | "ExpiryInPast"
  | "TooManyActionTypes"
  | "TooManyRecipients"
  | "PurposeUriTooLong"
  | "InvalidSlashProof"
  | "MathOverflow"
  | "ZeroAmount"
  | "EmptyAllowlist"
  | "DuplicateAllowlistEntry"
  | "DomainSetMismatch"
  | "DomainNotAllowed"
  | "UnauthorizedSigner"
  | "ProtocolPaused"
  | "StakeBelowMinimum"
  | "InvalidDomainProof"
  | "DomainTooLong"
  | "MerkleProofTooDeep"
  | "InvalidExtension"
  | "DelegationScopeExceeded"
  | "DelegationDepthExceeded"
  | "OathNotTerminal"
  | "VaultNotEmpty"
  | "AgentNameTooLong"
  | "MetadataUriTooLong"
  | "KeeperFeeTooHigh"
  | "ParentOathStillActive"
  | "InvalidDelegationLink"
  | "InvalidReceiptSequence"
  | "InvalidAgentProfile";

export interface OathAccountView {
  oathPda: PublicKey;
  user: PublicKey;
  agent: PublicKey;
  oathId: bigint;
  purposeHash: Uint8Array;
  purposeUri: string;
  spendCap: bigint;
  spent: bigint;
  perTxCap: bigint;
  stakeAmount: bigint;
  stakeVault: PublicKey;
  allowedActionTypes: ActionType[];
  allowedRecipients: PublicKey[];
  allowedDomainsHash: Uint8Array;
  expiry: number;
  createdAt: number;
  status: OathStatus;
  actionCount: number;
  bump: number;
  vaultBump: number;
}

export interface ProtocolConfigView {
  pda: PublicKey;
  authority: PublicKey;
  oraclePubkey: PublicKey;
  keeperFeeLamports: bigint;
  minStakeLamports: bigint;
  paused: boolean;
  bump: number;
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

export interface DelegationLinkView {
  pda: PublicKey;
  parentOath: PublicKey;
  childOath: PublicKey;
  delegator: PublicKey;
  subAgent: PublicKey;
  depth: number;
  createdAt: number;
  bump: number;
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

export interface OathTemplate {
  id: string;
  title: string;
  category: "DeFi" | "Commerce" | "Research" | "Treasury" | "Tooling";
  description: string;
  purpose: string;
  spendCapUsdc: number;
  perTxCapUsdc: number;
  expiryHours: number;
  stakeSol: number;
  allowedActionTypes: ActionType[];
  allowedDomains: string[];
  recipientHints: string[];
}
