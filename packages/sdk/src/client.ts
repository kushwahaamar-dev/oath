import { type IdlAccounts, type IdlTypes, Program } from "@coral-xyz/anchor";
import {
  getAssociatedTokenAddressSync,
  getMinimumBalanceForRentExemptAccount,
  TOKEN_PROGRAM_ID,
  unpackAccount,
} from "@solana/spl-token";
import {
  type Connection,
  type GetProgramAccountsFilter,
  type Keypair,
  PublicKey,
  type Signer,
  SystemProgram,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import BN from "bn.js";
import bs58 from "bs58";

import { waitForTransaction } from "./connection.js";
import { DEFAULT_PROGRAM_ID, MAX_DELEGATION_DEPTH } from "./constants.js";
import type { OathGuardTransport } from "./guard.js";
import { OATH_IDL, type OathIdl } from "./idl.js";
import { buildSlashSignatureIx } from "./oracle.js";
import {
  deriveActionReceiptPda,
  deriveAgentProfilePda,
  deriveConfigPda,
  deriveOathPda,
  derivePurse,
  deriveVaultPda,
} from "./pda.js";
import {
  closePurseIxs,
  fundPurseIxs,
  openPurseIxs,
  withdrawIx,
} from "./purse.js";
import { verifyActionScope } from "./scope.js";
import { newOathId } from "./terms.js";
import type {
  ActionIntent,
  ActionReceiptView,
  ActionType,
  AgentProfileView,
  OathAccountView,
  OathStatus,
  OathTerms,
  ProtocolConfigView,
  PurseView,
  ScopeCheckResult,
} from "./types.js";

// Oath account layout: 8-byte Anchor discriminator, then `user` and `agent`
// as fixed 32-byte pubkeys ahead of any variable-length field.
const OATH_USER_OFFSET = 8;
const OATH_AGENT_OFFSET = 40;

type Accounts = IdlAccounts<OathIdl>;
type ActionVariant = IdlTypes<OathIdl>["actionType"];

/** Anchor writes the enum value `ApiCall` as `{ apiCall: {} }`. */
function toVariant(name: ActionType): ActionVariant {
  return {
    [name[0]!.toLowerCase() + name.slice(1)]: {},
  } as unknown as ActionVariant;
}

function fromVariant<T extends string>(variant: object): T {
  const key = Object.keys(variant)[0]!;
  return (key[0]!.toUpperCase() + key.slice(1)) as T;
}

const big = (n: BN) => BigInt(n.toString());
const proofStep = (b: Uint8Array) => bytes32(b, "A Merkle proof step");
const U64_MAX = 2n ** 64n - 1n;

/** bn.js writes a negative number as its absolute value, so check the range. */
const bn = (n: bigint | number) => {
  if (typeof n === "number" && !Number.isSafeInteger(n)) {
    throw new RangeError(
      `Amount ${n} is not a whole number JavaScript can hold`,
    );
  }
  const value = BigInt(n);
  if (value < 0n || value > U64_MAX) {
    throw new RangeError(
      `Amount ${value} does not fit in an unsigned 64-bit number`,
    );
  }
  return new BN(value.toString());
};
const maybe = (n: bigint | number | null | undefined) =>
  n == null ? null : bn(n);

/** Unix seconds as a number. Times past 2^53 are far beyond any date, so they are capped. */
const seconds = (n: BN) => {
  const value = big(n);
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  return Number(value > max ? max : value < -max ? -max : value);
};

/** A fixed-size byte array must be exactly that size: borsh would pad or cut it. */
const bytes32 = (b: Uint8Array | number[], what = "Hash") => {
  if (b.length !== 32) {
    throw new RangeError(`${what} must be 32 bytes, got ${b.length}`);
  }
  return Array.from(b);
};

function toOathView(
  oathPda: PublicKey,
  raw: Accounts["oath"],
): OathAccountView {
  return {
    oathPda,
    user: raw.user,
    agent: raw.agent,
    oathId: big(raw.oathId),
    purposeHash: Uint8Array.from(raw.purposeHash),
    purposeUri: raw.purposeUri,
    spendCap: big(raw.spendCap),
    spent: big(raw.spent),
    perTxCap: big(raw.perTxCap),
    stakeAmount: big(raw.stakeAmount),
    stakeVault: raw.stakeVault,
    allowedActionTypes: raw.allowedActionTypes.map((t) =>
      fromVariant<ActionType>(t),
    ),
    allowedRecipients: raw.allowedRecipients,
    allowedDomainsHash: Uint8Array.from(raw.allowedDomainsHash),
    expiry: seconds(raw.expiry),
    createdAt: seconds(raw.createdAt),
    status: fromVariant<OathStatus>(raw.status),
    actionCount: raw.actionCount,
    bump: raw.bump,
    vaultBump: raw.vaultBump,
    keeperFee: big(raw.keeperFee),
    parent: raw.parent.equals(PublicKey.default) ? null : raw.parent,
    depth: raw.depth,
    returned: big(raw.returned),
  };
}

function toCreateArgs(oathId: bigint, terms: OathTerms) {
  return {
    oathId: bn(oathId),
    purposeHash: bytes32(terms.purposeHash, "purposeHash"),
    purposeUri: terms.purposeUri,
    spendCap: bn(terms.spendCap),
    perTxCap: bn(terms.perTxCap),
    stakeAmount: bn(terms.stakeAmount),
    allowedActionTypes: terms.allowedActionTypes.map(toVariant),
    allowedRecipients: terms.allowedRecipients,
    allowedDomainsHash: bytes32(terms.allowedDomainsHash, "allowedDomainsHash"),
    expiry: bn(terms.expiry),
  };
}

export interface OathClientConfig {
  connection: Connection;
  programId?: PublicKey;
}

/** Every oath above a sub-oath, from `fetchChain`. Leave it out for a root oath. */
type Chain = readonly Pick<OathAccountView, "oathPda">[];

const chainAccounts = (chain: Chain = []) =>
  chain.map(({ oathPda }) => ({
    pubkey: oathPda,
    isSigner: false,
    isWritable: false,
  }));

interface ActionParams {
  agent: PublicKey;
  oath: PublicKey;
  chain?: Chain;
  actionType: ActionType;
  recipient: PublicKey;
  amount: bigint;
  domain?: string;
  merkleProof?: Uint8Array[];
}

/** The parties to an oath. An `OathAccountView` fits. */
export interface OathParties {
  oathPda: PublicKey;
  user: PublicKey;
  agent: PublicKey;
}

/**
 * Reads oaths and builds every instruction of the program. Addresses that can
 * be worked out are worked out, so you pass only the parties.
 */
export class OathClient {
  readonly connection: Connection;
  readonly programId: PublicKey;
  private readonly program: Program<OathIdl>;
  private readonly config: PublicKey;

  constructor({
    connection,
    programId = DEFAULT_PROGRAM_ID,
  }: OathClientConfig) {
    this.connection = connection;
    this.programId = programId;
    this.config = deriveConfigPda(programId)[0];
    this.program = new Program<OathIdl>(
      { ...OATH_IDL, address: programId.toBase58() as OathIdl["address"] },
      { connection },
    );
  }

  private readonly vault = (oath: PublicKey) =>
    deriveVaultPda(oath, this.programId)[0];
  private readonly profile = (agent: PublicKey) =>
    deriveAgentProfilePda(agent, this.programId)[0];

  // ---- Reads ----

  async fetchOath(oath: PublicKey): Promise<OathAccountView | null> {
    const info = await this.connection.getAccountInfo(oath);
    if (!info) return null;
    // Anyone can create an account with an oath's bytes in it.
    if (!info.owner.equals(this.programId)) {
      throw new Error(
        `${oath.toBase58()} is not owned by the Oath program, so it is not an oath`,
      );
    }
    return toOathView(
      oath,
      this.program.coder.accounts.decode("oath", info.data),
    );
  }

  async fetchAllOaths(): Promise<OathAccountView[]> {
    return this.fetchOaths([]);
  }

  async fetchOathsByUser(user: PublicKey): Promise<OathAccountView[]> {
    const rows = await this.fetchOaths([
      { memcmp: { offset: OATH_USER_OFFSET, bytes: user.toBase58() } },
    ]);
    return rows.filter((o) => o.user.equals(user));
  }

  async fetchOathsByAgent(agent: PublicKey): Promise<OathAccountView[]> {
    const rows = await this.fetchOaths([
      { memcmp: { offset: OATH_AGENT_OFFSET, bytes: agent.toBase58() } },
    ]);
    return rows.filter((o) => o.agent.equals(agent));
  }

  private async fetchOaths(
    filters: GetProgramAccountsFilter[],
  ): Promise<OathAccountView[]> {
    const rows = await this.program.account.oath.all(filters);
    return rows
      .map((r) => toOathView(r.publicKey, r.account))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async fetchConfig(): Promise<ProtocolConfigView | null> {
    const raw = await this.program.account.protocolConfig.fetchNullable(
      this.config,
    );
    return (
      raw && {
        ...raw,
        pda: this.config,
        keeperFeeLamports: big(raw.keeperFeeLamports),
        minStakeLamports: big(raw.minStakeLamports),
        initializedAt: seconds(raw.initializedAt),
      }
    );
  }

  async fetchAgentProfile(agent: PublicKey): Promise<AgentProfileView | null> {
    const pda = this.profile(agent);
    const raw = await this.program.account.agentProfile.fetchNullable(pda);
    return (
      raw && {
        ...raw,
        pda,
        oathsCreated: big(raw.oathsCreated),
        oathsFulfilled: big(raw.oathsFulfilled),
        oathsSlashed: big(raw.oathsSlashed),
        oathsRevoked: big(raw.oathsRevoked),
        totalStakeLamports: big(raw.totalStakeLamports),
        totalSlashedLamports: big(raw.totalSlashedLamports),
        totalActionsRecorded: big(raw.totalActionsRecorded),
        registeredAt: seconds(raw.registeredAt),
      }
    );
  }

  /**
   * The oaths above a sub-oath, from its parent up to the root. Empty for a root
   * oath. It ends early if one of them has been closed, which stops the sub-oath
   * for good.
   */
  async fetchChain(
    oath: Pick<OathAccountView, "parent">,
  ): Promise<OathAccountView[]> {
    const chain: OathAccountView[] = [];
    let { parent } = oath;
    while (parent) {
      if (chain.length === MAX_DELEGATION_DEPTH) {
        throw new Error(
          "The delegation chain is deeper than the program allows",
        );
      }
      const above = await this.fetchOath(parent);
      if (!above) break;
      chain.push(above);
      ({ parent } = above);
    }
    return chain;
  }

  /** The oaths this one's agent has given to sub-agents. */
  async fetchSubOaths(
    oath: Pick<OathAccountView, "oathPda" | "agent">,
  ): Promise<OathAccountView[]> {
    const given = await this.fetchOathsByUser(oath.agent);
    return given.filter((o) => o.parent?.equals(oath.oathPda));
  }

  async fetchActionReceipt(
    oath: PublicKey,
    seq: number,
  ): Promise<ActionReceiptView | null> {
    const [pda] = deriveActionReceiptPda(oath, seq, this.programId);
    const raw = await this.program.account.actionReceipt.fetchNullable(pda);
    return (
      raw && {
        ...raw,
        pda,
        actionType: fromVariant<ActionType>(raw.actionType),
        amount: big(raw.amount),
        domainHash: Uint8Array.from(raw.domainHash),
        recordedAt: seconds(raw.recordedAt),
      }
    );
  }

  /** The purse an oath spends from. For a sub-oath, pass its root. */
  async fetchPurse(
    user: PublicKey,
    rootOath: PublicKey,
  ): Promise<PurseView | null> {
    const address = derivePurse(user, rootOath);
    const info = await this.connection.getAccountInfo(address);
    if (!info?.owner.equals(TOKEN_PROGRAM_ID)) return null;
    const account = unpackAccount(address, info);
    return {
      address,
      owner: account.owner,
      mint: account.mint,
      balance: account.amount,
      approved: account.delegate?.equals(rootOath)
        ? account.delegatedAmount
        : 0n,
    };
  }

  /** Check an action against the oath as it is on chain, without sending it. */
  async verifyOnChain(
    oathPda: PublicKey,
    intent: ActionIntent,
  ): Promise<{ oath: OathAccountView | null; check: ScopeCheckResult }> {
    const oath = await this.fetchOath(oathPda);
    return {
      oath,
      check: oath
        ? verifyActionScope(
            oath,
            intent,
            undefined,
            await this.fetchChain(oath),
          )
        : {
            allowed: false,
            code: "OathNotActive",
            reason: `Oath ${oathPda.toBase58()} does not exist on chain.`,
          },
    };
  }

  // ---- Setting up ----

  /** The user and the agent must both sign. */
  async buildCreateOathIx(params: {
    user: PublicKey;
    agent: PublicKey;
    terms: OathTerms;
    oathId?: bigint;
  }): Promise<{ ix: TransactionInstruction; oath: PublicKey }> {
    const { user, agent, terms, oathId = newOathId() } = params;
    const [oath] = deriveOathPda(user, agent, oathId, this.programId);
    const ix = await this.program.methods
      .createOath(toCreateArgs(oathId, terms))
      .accountsStrict({
        user,
        agent,
        oath,
        stakeVault: this.vault(oath),
        config: this.config,
        agentProfile: this.profile(agent),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { ix, oath };
  }

  /**
   * Put money under an oath. The purse stays the user's own token account. The
   * oath may spend all that is in it, or only `approve`. Call it again to add
   * more. The user signs.
   */
  async buildFundPurseIxs(params: {
    user: PublicKey;
    oath: PublicKey;
    mint: PublicKey;
    amount: bigint;
    approve?: bigint;
  }): Promise<TransactionInstruction[]> {
    const { user, oath, mint, amount } = params;
    const [supply, purse] = await Promise.all([
      this.connection.getTokenSupply(mint),
      this.fetchPurse(user, oath),
    ]);
    const token = { mint, decimals: supply.value.decimals };
    const approve = params.approve ?? (purse?.balance ?? 0n) + amount;
    if (purse) return fundPurseIxs({ user, oath, token, amount, approve });
    const [rent, held] = await Promise.all([
      getMinimumBalanceForRentExemptAccount(this.connection),
      this.connection.getBalance(derivePurse(user, oath)),
    ]);
    return openPurseIxs({
      user,
      oath,
      token,
      amount,
      approve,
      missingLamports: Math.max(0, rent - held),
    });
  }

  /**
   * Take all the money back and close the purse. The user signs. Only an empty
   * purse can be closed, so a coin that someone sends it in the meantime makes
   * this fail. `buildWithdrawIxs` always works.
   */
  async buildClosePurseIxs(params: {
    user: PublicKey;
    oath: PublicKey;
  }): Promise<TransactionInstruction[]> {
    const purse = await this.readPurse(params);
    return purse ? closePurseIxs({ ...params, ...purse }) : [];
  }

  /** Take money back from the purse, by default all of it. The user signs. */
  async buildWithdrawIxs(params: {
    user: PublicKey;
    oath: PublicKey;
    amount?: bigint;
  }): Promise<TransactionInstruction[]> {
    const purse = await this.readPurse(params);
    const amount = params.amount ?? purse?.balance ?? 0n;
    return purse && amount > 0n
      ? [withdrawIx({ ...params, ...purse, amount })]
      : [];
  }

  private async readPurse(params: { user: PublicKey; oath: PublicKey }) {
    const purse = await this.fetchPurse(params.user, params.oath);
    if (!purse) return null;
    const { mint, balance } = purse;
    const supply = await this.connection.getTokenSupply(mint);
    return { token: { mint, decimals: supply.value.decimals }, balance };
  }

  async buildRegisterAgentIx(params: {
    authority: PublicKey;
    agent: PublicKey;
    name: string;
    metadataUri?: string;
  }): Promise<TransactionInstruction> {
    return this.program.methods
      .registerAgent({
        name: params.name,
        metadataUri: params.metadataUri ?? "",
      })
      .accountsStrict({
        authority: params.authority,
        agent: params.agent,
        agentProfile: this.profile(params.agent),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  // ---- What the agent does ----

  /**
   * Pay from the purse. Only the agent signs, and whoever submits the
   * transaction pays the fee.
   */
  async buildPayIx(params: {
    agent: PublicKey;
    oath: PublicKey;
    purse: PublicKey;
    mint: PublicKey;
    /** The wallet being paid. Its associated token account must exist. */
    recipient: PublicKey;
    amount: bigint;
    domain?: string;
    merkleProof?: Uint8Array[];
    chain?: Chain;
  }): Promise<TransactionInstruction> {
    return this.program.methods
      .pay({
        amount: bn(params.amount),
        domain: params.domain ?? "",
        merkleProof: (params.merkleProof ?? []).map(proofStep),
      })
      .accountsStrict({
        agent: params.agent,
        oath: params.oath,
        purse: params.purse,
        mint: params.mint,
        recipientToken: getAssociatedTokenAddressSync(
          params.mint,
          params.recipient,
          true,
        ),
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .remainingAccounts(chainAccounts(params.chain))
      .instruction();
  }

  /** Declare an action the chain cannot do, such as an API call. Moves no money. */
  async buildRecordActionIx(
    params: ActionParams,
  ): Promise<TransactionInstruction> {
    return this.program.methods
      .recordAction(this.actionArgs(params))
      .accountsStrict({ agent: params.agent, oath: params.oath })
      .remainingAccounts(chainAccounts(params.chain))
      .instruction();
  }

  /** The same, plus an account other programs can read. The agent pays its rent. */
  async buildRecordActionWithReceiptIx(
    params: ActionParams & { expectedSeq: number },
  ): Promise<{ ix: TransactionInstruction; receipt: PublicKey }> {
    const { agent, oath, expectedSeq } = params;
    const [receipt] = deriveActionReceiptPda(oath, expectedSeq, this.programId);
    const ix = await this.program.methods
      .recordActionWithReceipt({ expectedSeq, ...this.actionArgs(params) })
      .accountsStrict({
        agent,
        oath,
        receipt,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts(chainAccounts(params.chain))
      .instruction();
    return { ix, receipt };
  }

  private actionArgs(params: ActionParams) {
    return {
      actionType: toVariant(params.actionType),
      recipient: params.recipient,
      amount: bn(params.amount),
      domain: params.domain ?? "",
      merkleProof: (params.merkleProof ?? []).map(proofStep),
    };
  }

  // ---- Delegation ----

  /**
   * Give a sub-agent a narrower oath. Both agents sign. `domainsProof` comes
   * from `DomainMerkleTree.narrow` when the sub-oath covers fewer websites.
   * When the parent is a sub-oath itself, `chain` is the parent's.
   */
  async buildDelegateOathIx(params: {
    delegator: PublicKey;
    subAgent: PublicKey;
    parentOath: PublicKey;
    chain?: Chain;
    terms: OathTerms;
    domainsProof?: Uint8Array[];
    oathId?: bigint;
  }): Promise<{ ix: TransactionInstruction; oath: PublicKey }> {
    const { delegator, subAgent, parentOath, terms } = params;
    const { oathId = newOathId() } = params;
    const [oath] = deriveOathPda(delegator, subAgent, oathId, this.programId);
    const ix = await this.program.methods
      .delegateOath(
        toCreateArgs(oathId, terms),
        (params.domainsProof ?? []).map(proofStep),
      )
      .accountsStrict({
        delegator,
        subAgent,
        parentOath,
        config: this.config,
        childOath: oath,
        childStakeVault: this.vault(oath),
        agentProfile: this.profile(subAgent),
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts(chainAccounts(params.chain))
      .instruction();
    return { ix, oath };
  }

  /**
   * Give the budget a sub-oath never spent back to its parent, once either has
   * ended. Anyone can.
   */
  async buildSettleDelegationIx(
    child: Pick<OathAccountView, "oathPda" | "parent">,
  ): Promise<TransactionInstruction> {
    if (!child.parent) {
      throw new Error("This oath has no parent to settle with");
    }
    return this.program.methods
      .settleDelegation()
      .accountsStrict({ parentOath: child.parent, childOath: child.oathPda })
      .instruction();
  }

  // ---- Changing and ending an oath ----

  /**
   * Raise limits on a root oath. The user signs. Moving the end also needs
   * `agent` to sign, because its stake waits until then.
   */
  async buildExtendOathIx(params: {
    user: PublicKey;
    oath: PublicKey;
    agent?: PublicKey;
    newExpiry?: number | null;
    newSpendCap?: bigint | null;
    newPerTxCap?: bigint | null;
    additionalRecipients?: PublicKey[];
  }): Promise<TransactionInstruction> {
    return this.program.methods
      .extendOath({
        newExpiry: maybe(params.newExpiry),
        newSpendCap: maybe(params.newSpendCap),
        newPerTxCap: maybe(params.newPerTxCap),
        additionalRecipients: params.additionalRecipients ?? [],
      })
      .accountsStrict({
        user: params.user,
        agent: params.agent ?? null,
        oath: params.oath,
      })
      .instruction();
  }

  private ending({ oathPda, user, agent }: OathParties) {
    return {
      user,
      oath: oathPda,
      agent,
      stakeVault: this.vault(oathPda),
      agentProfile: this.profile(agent),
      systemProgram: SystemProgram.programId,
    };
  }

  /** End the oath now. The user signs. The stake returns to the agent. */
  async buildRevokeOathIx(oath: OathParties): Promise<TransactionInstruction> {
    return this.program.methods
      .revokeOath()
      .accountsStrict(this.ending(oath))
      .instruction();
  }

  /** Confirm the job is done. The user signs. The stake returns to the agent. */
  async buildFulfillOathIx(oath: OathParties): Promise<TransactionInstruction> {
    return this.program.methods
      .fulfillOath()
      .accountsStrict(this.ending(oath))
      .instruction();
  }

  /** Return the stake a day after expiry. Anyone can, and earns the keeper fee. */
  async buildExpireOathIx(
    params: Pick<OathParties, "oathPda" | "agent"> & { keeper: PublicKey },
  ): Promise<TransactionInstruction> {
    const { oathPda, agent, keeper } = params;
    return this.program.methods
      .expireOath()
      .accountsStrict({
        keeper,
        oath: oathPda,
        agent,
        stakeVault: this.vault(oathPda),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  /**
   * Reclaim the rent of an ended oath, about an hour after it was made at the
   * earliest. The user signs. Settle a sub-oath first.
   */
  async buildCloseOathIx(
    params: Pick<OathParties, "oathPda" | "user">,
  ): Promise<TransactionInstruction> {
    const { oathPda, user } = params;
    return this.program.methods
      .closeOath()
      .accountsStrict({
        user,
        oath: oathPda,
        stakeVault: this.vault(oathPda),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  /**
   * Carry out the judge's ruling. Anyone can submit it. The signature check
   * must stay the first instruction of the transaction.
   */
  async buildSlashIxs(
    params: OathParties & {
      slasher: PublicKey;
      amount: bigint;
      evidenceHash: Uint8Array;
    } & (
        | { judge: PublicKey; signature: Uint8Array }
        | { judgeSecretKey: Uint8Array }
      ),
  ): Promise<[TransactionInstruction, TransactionInstruction]> {
    const { oathPda, amount, evidenceHash, slasher } = params;
    const config = await this.fetchConfig();
    if (!config) throw new Error("This deployment has no judge yet");
    const slash = await this.program.methods
      .slash({
        amount: bn(amount),
        evidenceHash: bytes32(evidenceHash, "evidenceHash"),
      })
      .accountsStrict({
        ...this.ending(params),
        slasher,
        instructionsSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        config: this.config,
      })
      .instruction();
    const { initializedAt } = config;
    const ruling = { initializedAt, oath: oathPda, amount, evidenceHash };
    return [buildSlashSignatureIx(ruling, params), slash];
  }

  // ---- Protocol settings ----

  /** Name the judge. Only the program's upgrade authority can. */
  async buildInitializeConfigIx(params: {
    authority: PublicKey;
    judge: PublicKey;
    keeperFeeLamports: bigint;
    minStakeLamports: bigint;
  }): Promise<TransactionInstruction> {
    const loader = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
    return this.program.methods
      .initializeConfig({
        oraclePubkey: params.judge,
        keeperFeeLamports: bn(params.keeperFeeLamports),
        minStakeLamports: bn(params.minStakeLamports),
      })
      .accountsStrict({
        authority: params.authority,
        config: this.config,
        programData: PublicKey.findProgramAddressSync(
          [this.programId.toBuffer()],
          loader,
        )[0],
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async buildUpdateConfigIx(params: {
    authority: PublicKey;
    newAuthority?: PublicKey;
    judge?: PublicKey;
    keeperFeeLamports?: bigint;
    minStakeLamports?: bigint;
    paused?: boolean;
  }): Promise<TransactionInstruction> {
    return this.program.methods
      .updateConfig({
        newAuthority: params.newAuthority ?? null,
        oraclePubkey: params.judge ?? null,
        keeperFeeLamports: maybe(params.keeperFeeLamports),
        minStakeLamports: maybe(params.minStakeLamports),
        paused: params.paused ?? null,
      })
      .accountsStrict({ authority: params.authority, config: this.config })
      .instruction();
  }

  // ---- Sending ----

  /** Sign, send and wait. Throws if the transaction failed. */
  async send(
    ixs: TransactionInstruction[],
    signers: Signer[],
  ): Promise<string> {
    const { blockhash, lastValidBlockHeight } =
      await this.connection.getLatestBlockhash();
    const tx = new Transaction({
      blockhash,
      lastValidBlockHeight,
      feePayer: signers[0]!.publicKey,
    }).add(...ixs);
    tx.sign(...signers);
    const signature = await this.connection.sendRawTransaction(tx.serialize());
    const expected = bs58.encode(tx.signature!);
    if (signature !== expected) {
      throw new Error(
        `The node answered with signature ${signature} for a transaction signed as ${expected}`,
      );
    }
    const landed = await waitForTransaction(
      this.connection,
      signature,
      lastValidBlockHeight,
    );
    if (!landed) {
      throw new Error(
        `Transaction ${signature} expired before the chain took it. Nothing happened, so it is safe to try again.`,
      );
    }
    if (landed.err) {
      throw new Error(
        `Transaction ${signature} failed: ${JSON.stringify(landed.err)}`,
      );
    }
    return signature;
  }

  /** Lets `withOathGuard` record each action as this agent. */
  asGuardTransport(agent: Keypair): OathGuardTransport {
    return {
      fetchOath: (oathPda) => this.fetchOath(oathPda),
      recordAction: async ({ oathPda, chain, intent }) => {
        const ix = await this.buildRecordActionIx({
          ...intent,
          agent: agent.publicKey,
          oath: oathPda,
          chain,
          recipient: new PublicKey(intent.recipient),
        });
        return this.send([ix], [agent]);
      },
    };
  }
}
