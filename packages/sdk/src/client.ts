import anchor, { type Idl, type Wallet } from "@coral-xyz/anchor";
const { AnchorProvider, BN, Program } = anchor;
import {
  Connection,
  type GetProgramAccountsFilter,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import { createRequire } from "node:module";

import { DEFAULT_PROGRAM_ID } from "./constants.js";
import type { OathGuardTransport } from "./guard.js";
import { buildEd25519AttestationIx } from "./oracle.js";
import {
  deriveActionReceiptPda,
  deriveAgentProfilePda,
  deriveConfigPda,
  deriveDelegationLinkPda,
  deriveOathPdas,
} from "./pda.js";
import { verifyActionScope } from "./scope.js";
import type {
  ActionIntent,
  ActionReceiptView,
  ActionType,
  AgentProfileView,
  DelegationLinkView,
  OathAccountView,
  OathStatus,
  ProtocolConfigView,
  ScopeCheckResult,
} from "./types.js";

const require = createRequire(import.meta.url);
const RAW_IDL = require("./idl/oath.json") as Idl;

// Oath account layout: 8-byte Anchor discriminator, then `user` and `agent`
// as fixed 32-byte pubkeys ahead of any variable-length field.
const OATH_USER_OFFSET = 8;
const OATH_AGENT_OFFSET = 40;

function makeReadonlyWallet(pubkey: PublicKey): Wallet {
  return {
    publicKey: pubkey,
    payer: Keypair.generate(),
    async signTransaction(tx) {
      return tx;
    },
    async signAllTransactions(txs) {
      return txs;
    },
  };
}

function makeKeypairWallet(kp: Keypair): Wallet {
  return {
    publicKey: kp.publicKey,
    payer: kp,
    async signTransaction(tx) {
      if ("partialSign" in tx) tx.partialSign(kp);
      return tx;
    },
    async signAllTransactions(txs) {
      for (const tx of txs) {
        if ("partialSign" in tx) tx.partialSign(kp);
      }
      return txs;
    },
  };
}

export function actionTypeToAnchorVariant(t: ActionType): Record<string, object> {
  const map: Record<ActionType, string> = {
    Payment: "payment",
    DataRead: "dataRead",
    ApiCall: "apiCall",
    TokenTransfer: "tokenTransfer",
    Signature: "signature",
    MultimodalInput: "multimodalInput",
  };
  return { [map[t]]: {} };
}

function parseActionType(v: Record<string, unknown>): ActionType {
  const k = Object.keys(v)[0] ?? "";
  const map: Record<string, ActionType> = {
    payment: "Payment",
    dataRead: "DataRead",
    apiCall: "ApiCall",
    tokenTransfer: "TokenTransfer",
    signature: "Signature",
    multimodalInput: "MultimodalInput",
  };
  const out = map[k];
  if (!out) throw new Error(`Unknown ActionType variant: ${k}`);
  return out;
}

function parseOathStatus(v: Record<string, unknown>): OathStatus {
  const k = Object.keys(v)[0] ?? "";
  const map: Record<string, OathStatus> = {
    active: "Active",
    revoked: "Revoked",
    slashed: "Slashed",
    fulfilled: "Fulfilled",
    expired: "Expired",
  };
  const out = map[k];
  if (!out) throw new Error(`Unknown OathStatus variant: ${k}`);
  return out;
}

function toOathView(pda: PublicKey, raw: Record<string, any>): OathAccountView {
  return {
    oathPda: pda,
    user: raw.user as PublicKey,
    agent: raw.agent as PublicKey,
    oathId: BigInt((raw.oathId as anchor.BN).toString()),
    purposeHash: Uint8Array.from(raw.purposeHash as number[]),
    purposeUri: raw.purposeUri as string,
    spendCap: BigInt((raw.spendCap as anchor.BN).toString()),
    spent: BigInt((raw.spent as anchor.BN).toString()),
    perTxCap: BigInt((raw.perTxCap as anchor.BN).toString()),
    stakeAmount: BigInt((raw.stakeAmount as anchor.BN).toString()),
    stakeVault: raw.stakeVault as PublicKey,
    allowedActionTypes: (raw.allowedActionTypes as Record<string, unknown>[]).map(
      parseActionType,
    ),
    allowedRecipients: raw.allowedRecipients as PublicKey[],
    allowedDomainsHash: Uint8Array.from(raw.allowedDomainsHash as number[]),
    expiry: (raw.expiry as anchor.BN).toNumber(),
    createdAt: (raw.createdAt as anchor.BN).toNumber(),
    status: parseOathStatus(raw.status as Record<string, unknown>),
    actionCount: raw.actionCount as number,
    bump: raw.bump as number,
    vaultBump: raw.vaultBump as number,
  };
}

export interface OathClientConfig {
  connection: Connection;
  programId?: PublicKey;
  payer?: Keypair;
}

export class OathClient {
  readonly connection: Connection;
  readonly programId: PublicKey;
  private readonly program: anchor.Program<Idl>;

  constructor(config: OathClientConfig) {
    this.connection = config.connection;
    this.programId = config.programId ?? DEFAULT_PROGRAM_ID;
    const wallet = config.payer
      ? makeKeypairWallet(config.payer)
      : makeReadonlyWallet(PublicKey.default);
    const provider = new AnchorProvider(this.connection, wallet, {
      commitment: "confirmed",
    });
    const idlWithAddress: Idl = {
      ...RAW_IDL,
      address: this.programId.toBase58(),
    };
    this.program = new Program(idlWithAddress, provider);
  }

  // ---- Reads ----

  async fetchOath(oathPda: PublicKey): Promise<OathAccountView | null> {
    const acc = await (this.program.account as any).oath.fetchNullable(oathPda);
    if (!acc) return null;
    return toOathView(oathPda, acc);
  }

  async fetchAllOaths(): Promise<OathAccountView[]> {
    return this.fetchOaths([]);
  }

  async fetchOathsByUser(user: PublicKey): Promise<OathAccountView[]> {
    const rows = await this.fetchOaths([{ memcmp: { offset: OATH_USER_OFFSET, bytes: user.toBase58() } }]);
    return rows.filter((o) => o.user.equals(user));
  }

  async fetchOathsByAgent(agent: PublicKey): Promise<OathAccountView[]> {
    const rows = await this.fetchOaths([{ memcmp: { offset: OATH_AGENT_OFFSET, bytes: agent.toBase58() } }]);
    return rows.filter((o) => o.agent.equals(agent));
  }

  private async fetchOaths(filters: GetProgramAccountsFilter[]): Promise<OathAccountView[]> {
    const rows = (await (this.program.account as any).oath.all(filters)) as Array<{
      publicKey: PublicKey;
      account: Record<string, any>;
    }>;
    return rows
      .map((r) => toOathView(r.publicKey, r.account))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async fetchConfig(): Promise<ProtocolConfigView | null> {
    const [pda] = deriveConfigPda(this.programId);
    const raw = await (this.program.account as any).protocolConfig.fetchNullable(pda);
    if (!raw) return null;
    return {
      pda,
      authority: raw.authority,
      oraclePubkey: raw.oraclePubkey,
      keeperFeeLamports: BigInt(raw.keeperFeeLamports.toString()),
      minStakeLamports: BigInt(raw.minStakeLamports.toString()),
      paused: Boolean(raw.paused),
      bump: raw.bump,
    };
  }

  async fetchAgentProfile(agent: PublicKey): Promise<AgentProfileView | null> {
    const [pda] = deriveAgentProfilePda(agent, this.programId);
    const raw = await (this.program.account as any).agentProfile.fetchNullable(pda);
    if (!raw) return null;
    return {
      pda,
      agent: raw.agent,
      authority: raw.authority,
      name: raw.name,
      metadataUri: raw.metadataUri,
      oathsCreated: BigInt(raw.oathsCreated.toString()),
      oathsFulfilled: BigInt(raw.oathsFulfilled.toString()),
      oathsSlashed: BigInt(raw.oathsSlashed.toString()),
      oathsRevoked: BigInt(raw.oathsRevoked.toString()),
      totalStakeLamports: BigInt(raw.totalStakeLamports.toString()),
      totalSlashedLamports: BigInt(raw.totalSlashedLamports.toString()),
      totalActionsRecorded: BigInt(raw.totalActionsRecorded.toString()),
      registeredAt: raw.registeredAt.toNumber(),
      bump: raw.bump,
    };
  }

  async fetchDelegationLink(
    childOath: PublicKey,
  ): Promise<DelegationLinkView | null> {
    const [pda] = deriveDelegationLinkPda(childOath, this.programId);
    const raw = await (this.program.account as any).delegationLink.fetchNullable(pda);
    if (!raw) return null;
    return {
      pda,
      parentOath: raw.parentOath,
      childOath: raw.childOath,
      delegator: raw.delegator,
      subAgent: raw.subAgent,
      depth: raw.depth,
      createdAt: raw.createdAt.toNumber(),
      bump: raw.bump,
    };
  }

  async fetchAllDelegationLinks(): Promise<DelegationLinkView[]> {
    const rows = (await (this.program.account as any).delegationLink.all()) as Array<{
      publicKey: PublicKey;
      account: Record<string, any>;
    }>;
    return rows.map((r) => ({
      pda: r.publicKey,
      parentOath: r.account.parentOath,
      childOath: r.account.childOath,
      delegator: r.account.delegator,
      subAgent: r.account.subAgent,
      depth: r.account.depth,
      createdAt: r.account.createdAt.toNumber(),
      bump: r.account.bump,
    }));
  }

  async fetchActionReceipt(
    oathPda: PublicKey,
    seq: number,
  ): Promise<ActionReceiptView | null> {
    const [pda] = deriveActionReceiptPda(oathPda, seq, this.programId);
    const raw = await (this.program.account as any).actionReceipt.fetchNullable(pda);
    if (!raw) return null;
    return {
      pda,
      oath: raw.oath,
      seq: raw.seq,
      actionType: parseActionType(raw.actionType),
      recipient: raw.recipient,
      amount: BigInt((raw.amount as anchor.BN).toString()),
      domainHash: Uint8Array.from(raw.domainHash as number[]),
      recordedAt: raw.recordedAt.toNumber(),
      bump: raw.bump,
    };
  }

  async verifyOnChain(
    oathPda: PublicKey,
    intent: ActionIntent,
  ): Promise<{ oath: OathAccountView | null; check: ScopeCheckResult }> {
    const oath = await this.fetchOath(oathPda);
    if (!oath) {
      return {
        oath: null,
        check: {
          allowed: false,
          code: "OathNotActive",
          reason: `Oath ${oathPda.toBase58()} does not exist on-chain.`,
        },
      };
    }
    return { oath, check: verifyActionScope(oath, intent) };
  }

  // ---- Instruction Builders ----

  async buildCreateOathIx(params: {
    user: PublicKey;
    agent: PublicKey;
    oathId: bigint;
    purposeHash: Uint8Array;
    purposeUri: string;
    spendCap: bigint;
    perTxCap: bigint;
    stakeAmount: bigint;
    allowedActionTypes: ActionType[];
    allowedRecipients: PublicKey[];
    allowedDomainsHash: Uint8Array;
    expiry: number;
    agentProfile?: PublicKey | null;
  }): Promise<{ ix: TransactionInstruction; oath: PublicKey; vault: PublicKey }> {
    const { oath, vault } = deriveOathPdas(
      params.user,
      params.agent,
      params.oathId,
      this.programId,
    );
    const ix = await (this.program.methods as any)
      .createOath({
        oathId: new BN(params.oathId.toString()),
        purposeHash: Array.from(params.purposeHash),
        purposeUri: params.purposeUri,
        spendCap: new BN(params.spendCap.toString()),
        perTxCap: new BN(params.perTxCap.toString()),
        stakeAmount: new BN(params.stakeAmount.toString()),
        allowedActionTypes: params.allowedActionTypes.map(actionTypeToAnchorVariant),
        allowedRecipients: params.allowedRecipients,
        allowedDomainsHash: Array.from(params.allowedDomainsHash),
        expiry: new BN(params.expiry),
      })
      .accounts({
        user: params.user,
        agent: params.agent,
        oath,
        stakeVault: vault,
        config: deriveConfigPda(this.programId)[0],
        agentProfile: params.agentProfile ?? null,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { ix, oath, vault };
  }

  async buildRecordActionIx(params: {
    agent: PublicKey;
    oath: PublicKey;
    actionType: ActionType;
    recipient: PublicKey;
    amount: bigint;
    domain?: string;
    domainSet?: string;
  }): Promise<TransactionInstruction> {
    return (this.program.methods as any)
      .recordAction({
        actionType: actionTypeToAnchorVariant(params.actionType),
        recipient: params.recipient,
        amount: new BN(params.amount.toString()),
        domain: params.domain ?? "",
        domainSet: params.domainSet ?? "",
      })
      .accounts({ agent: params.agent, oath: params.oath })
      .instruction();
  }

  async buildRecordActionWithDomainIx(params: {
    agent: PublicKey;
    oath: PublicKey;
    actionType: ActionType;
    recipient: PublicKey;
    amount: bigint;
    domain: string;
    merkleProof: Uint8Array[];
  }): Promise<TransactionInstruction> {
    return (this.program.methods as any)
      .recordActionWithDomain({
        actionType: actionTypeToAnchorVariant(params.actionType),
        recipient: params.recipient,
        amount: new BN(params.amount.toString()),
        domain: params.domain,
        merkleProof: params.merkleProof.map((p) => Array.from(p)),
      })
      .accounts({ agent: params.agent, oath: params.oath })
      .instruction();
  }

  async buildRecordActionWithReceiptIx(params: {
    agent: PublicKey;
    oath: PublicKey;
    expectedSeq: number;
    actionType: ActionType;
    recipient: PublicKey;
    amount: bigint;
    domain?: string;
    merkleProof?: Uint8Array[];
  }): Promise<{ ix: TransactionInstruction; receipt: PublicKey }> {
    const [receipt] = deriveActionReceiptPda(
      params.oath,
      params.expectedSeq,
      this.programId,
    );
    const ix = await (this.program.methods as any)
      .recordActionWithReceipt({
        expectedSeq: params.expectedSeq,
        actionType: actionTypeToAnchorVariant(params.actionType),
        recipient: params.recipient,
        amount: new BN(params.amount.toString()),
        domain: params.domain ?? "",
        merkleProof: (params.merkleProof ?? []).map((p) => Array.from(p)),
      })
      .accounts({
        agent: params.agent,
        oath: params.oath,
        receipt,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { ix, receipt };
  }

  async buildCascadeRevokeDelegatedIx(params: {
    caller: PublicKey;
    parentOath: PublicKey;
    childOath: PublicKey;
    subAgent: PublicKey;
    childVault: PublicKey;
  }): Promise<TransactionInstruction> {
    const [delegationLink] = deriveDelegationLinkPda(
      params.childOath,
      this.programId,
    );
    return (this.program.methods as any)
      .cascadeRevokeDelegated()
      .accounts({
        caller: params.caller,
        parentOath: params.parentOath,
        childOath: params.childOath,
        delegationLink,
        agent: params.subAgent,
        childStakeVault: params.childVault,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async buildExtendOathIx(params: {
    user: PublicKey;
    oath: PublicKey;
    newExpiry?: number | null;
    newSpendCap?: bigint | null;
    newPerTxCap?: bigint | null;
    additionalRecipients?: PublicKey[];
  }): Promise<TransactionInstruction> {
    return (this.program.methods as any)
      .extendOath({
        newExpiry:
          params.newExpiry !== undefined && params.newExpiry !== null
            ? new BN(params.newExpiry)
            : null,
        newSpendCap:
          params.newSpendCap !== undefined && params.newSpendCap !== null
            ? new BN(params.newSpendCap.toString())
            : null,
        newPerTxCap:
          params.newPerTxCap !== undefined && params.newPerTxCap !== null
            ? new BN(params.newPerTxCap.toString())
            : null,
        additionalRecipients: params.additionalRecipients ?? [],
      })
      .accounts({ user: params.user, oath: params.oath })
      .instruction();
  }

  async buildRevokeOathIx(params: {
    user: PublicKey;
    oath: PublicKey;
    agent: PublicKey;
    vault: PublicKey;
    agentProfile?: PublicKey | null;
  }): Promise<TransactionInstruction> {
    return (this.program.methods as any)
      .revokeOath()
      .accounts({
        user: params.user,
        oath: params.oath,
        agent: params.agent,
        stakeVault: params.vault,
        agentProfile: params.agentProfile ?? null,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async buildFulfillOathIx(params: {
    user: PublicKey;
    oath: PublicKey;
    agent: PublicKey;
    vault: PublicKey;
    agentProfile?: PublicKey | null;
  }): Promise<TransactionInstruction> {
    return (this.program.methods as any)
      .fulfillOath()
      .accounts({
        user: params.user,
        oath: params.oath,
        agent: params.agent,
        stakeVault: params.vault,
        agentProfile: params.agentProfile ?? null,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async buildExpireOathIx(params: {
    keeper: PublicKey;
    oath: PublicKey;
    agent: PublicKey;
    vault: PublicKey;
    config?: PublicKey | null;
  }): Promise<TransactionInstruction> {
    return (this.program.methods as any)
      .expireOath()
      .accounts({
        keeper: params.keeper,
        oath: params.oath,
        agent: params.agent,
        stakeVault: params.vault,
        config: params.config ?? null,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async buildCloseOathIx(params: {
    user: PublicKey;
    oath: PublicKey;
    vault: PublicKey;
  }): Promise<TransactionInstruction> {
    return (this.program.methods as any)
      .closeOath()
      .accounts({
        user: params.user,
        oath: params.oath,
        stakeVault: params.vault,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async buildSlashTx(params: {
    slasher: PublicKey;
    oath: PublicKey;
    user: PublicKey;
    vault: PublicKey;
    violationTxSig: Uint8Array;
    oraclePrivateKey: Uint8Array;
    agentProfile?: PublicKey | null;
  }): Promise<Transaction> {
    const ed25519Ix = buildEd25519AttestationIx({
      oraclePrivateKey: params.oraclePrivateKey,
      oathPda: params.oath,
      violationTxSig: params.violationTxSig,
    });
    const slashIx = await (this.program.methods as any)
      .slash({ violationTxSig: Array.from(params.violationTxSig) })
      .accounts({
        slasher: params.slasher,
        oath: params.oath,
        user: params.user,
        stakeVault: params.vault,
        instructionsSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        config: deriveConfigPda(this.programId)[0],
        agentProfile: params.agentProfile ?? null,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return new Transaction().add(ed25519Ix).add(slashIx);
  }

  /**
   * Create an `OathGuardTransport` bound to an agent keypair for use with `withOathGuard`.
   */
  asGuardTransport(agent: Keypair): OathGuardTransport {
    return {
      fetchOath: (oathPda) => this.fetchOath(oathPda),
      recordAction: async ({ oathPda, intent }) => {
        const recipient =
          typeof intent.recipient === "string"
            ? new PublicKey(intent.recipient)
            : intent.recipient;

        const ix =
          intent.domain && intent.merkleProof
            ? await this.buildRecordActionWithDomainIx({
                agent: agent.publicKey,
                oath: oathPda,
                actionType: intent.actionType,
                recipient,
                amount: intent.amount,
                domain: intent.domain,
                merkleProof: intent.merkleProof,
              })
            : await this.buildRecordActionIx({
                agent: agent.publicKey,
                oath: oathPda,
                actionType: intent.actionType,
                recipient,
                amount: intent.amount,
                domain: intent.domain,
              });

        const tx = new Transaction().add(ix);
        const sig = await this.connection.sendTransaction(tx, [agent]);
        await this.connection.confirmTransaction(sig, "confirmed");
        return sig;
      },
    };
  }
}
