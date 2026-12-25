import { Sandbox } from "@oath-protocol/sandbox";
import {
  deriveOathPda,
  errorCodeIn,
  OATH_IDL,
  type OathErrorCode,
  type OathTerms,
  oathTerms,
  type OathTermsInput,
  usdc,
} from "@oath-protocol/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  Keypair,
  type PublicKey,
  SendTransactionError,
  type TransactionInstruction,
} from "@solana/web3.js";
import { expect } from "vitest";

export const START = 1_800_000_000;
export const HOUR = 3600;
export const DAY = 24 * HOUR;

/** Exact terms, or the readable form of the ones that have one. */
type Terms = Partial<
  OathTerms & Pick<OathTermsInput, "recipients" | "websites" | "actionTypes">
>;

/** A person, their agent and a shop, on a fresh chain running the real program. */
export class World extends Sandbox {
  readonly bank = this.wallet();
  readonly user = this.wallet();
  readonly agent = this.wallet();
  readonly shop = Keypair.generate().publicKey;
  readonly thief = Keypair.generate().publicKey;
  usd!: PublicKey;

  constructor() {
    super({ now: START });
  }

  static async start(): Promise<World> {
    const world = new World();
    world.usd = await world.createDollars(world.bank);
    await world.give(world.user.publicKey, usdc(100));
    await world.give(world.shop, 0n);
    await world.give(world.thief, 0n);
    return world;
  }

  give(owner: PublicKey, amount: bigint) {
    return this.giveDollars(this.bank, this.usd, owner, amount);
  }

  async dollars(owner: PublicKey): Promise<bigint> {
    const account = getAssociatedTokenAddressSync(this.usd, owner, true);
    const { value } = await this.connection.getTokenAccountBalance(account);
    return BigInt(value.amount);
  }

  /** $20 in all, $5 a payment, the shop only, for one day. */
  terms(over: Terms = {}): OathTerms {
    const { websites, actionTypes, recipients = [this.shop], ...exact } = over;
    return {
      ...oathTerms({
        purpose: "Buy market data",
        recipients,
        websites,
        actionTypes,
        spendCap: usdc(20),
        perTxCap: usdc(5),
        stakeLamports: 10_000_000n,
        expiry: this.now + DAY,
      }),
      ...exact,
    };
  }

  private ids = 0n;

  /** This moment on the chain's clock in milliseconds, never the same twice. */
  newId(): bigint {
    return BigInt(this.now) * 1000n + this.ids++;
  }

  async createOath(
    over: Terms = {},
    { user = this.user, agent = this.agent, oathId = this.newId() } = {},
  ): Promise<PublicKey> {
    const { ix, oath } = await this.client.buildCreateOathIx({
      user: user.publicKey,
      agent: agent.publicKey,
      oathId,
      terms: this.terms(over),
    });
    await this.client.send([ix], [user, agent]);
    return oath;
  }

  async fund(
    oath: PublicKey,
    amount: bigint,
    approve = amount,
    user = this.user,
  ) {
    await this.client.send(
      await this.client.buildFundPurseIxs({
        user: user.publicKey,
        oath,
        mint: this.usd,
        amount,
        approve,
      }),
      [user],
    );
  }

  /** An oath with $20 in its purse. */
  async fundedOath(over: Terms = {}): Promise<PublicKey> {
    const oath = await this.createOath(over);
    await this.fund(oath, usdc(20));
    return oath;
  }

  async payIx(
    oath: PublicKey,
    amount: bigint,
    over: Partial<Parameters<Sandbox["client"]["buildPayIx"]>[0]> = {},
  ): Promise<TransactionInstruction> {
    const chain =
      over.chain ?? (await this.client.fetchChain(await this.oath(oath)));
    const rootPda = chain.at(-1)?.oathPda ?? oath;
    const purse = await this.client.fetchPurse(this.user.publicKey, rootPda);
    return this.client.buildPayIx({
      agent: this.agent.publicKey,
      oath,
      purse: purse?.address ?? rootPda,
      mint: this.usd,
      recipient: this.shop,
      amount,
      ...over,
      chain,
    });
  }

  async pay(
    oath: PublicKey,
    amount: bigint,
    over: Partial<Parameters<Sandbox["client"]["buildPayIx"]>[0]> & {
      signer?: Keypair;
    } = {},
  ): Promise<string> {
    const { signer = this.agent, ...rest } = over;
    const ix = await this.payIx(oath, amount, {
      agent: signer.publicKey,
      ...rest,
    });
    return this.client.send([ix], [this.bank, signer]);
  }

  async oath(address: PublicKey) {
    const oath = await this.client.fetchOath(address);
    if (!oath) throw new Error("Oath not found");
    return oath;
  }

  oathAddress(user: PublicKey, agent: PublicKey, id: bigint): PublicKey {
    return deriveOathPda(user, agent, id)[0];
  }
}

/** Anchor and token program errors the tests expect by name. */
const OTHER_ERRORS: Record<string, RegExp> = {
  ConstraintSeeds: /Error Code: ConstraintSeeds\./,
  ConstraintAddress: /Error Code: ConstraintAddress\./,
  ConstraintTokenMint: /Error Code: ConstraintTokenMint\./,
  AccountNotInitialized: /Error Code: AccountNotInitialized\./,
  AccountOwnedByWrongProgram: /Error Code: AccountOwnedByWrongProgram\./,
  AccountDiscriminatorMismatch: /Error Code: AccountDiscriminatorMismatch\./,
  AlreadyInUse: /already in use/,
  TokenInsufficientFunds: /Tokenkeg\S+ failed: custom program error: 0x1\b/,
  TokenOwnerMismatch: /Tokenkeg\S+ failed: custom program error: 0x4\b/,
  TokenNotEmpty: /Tokenkeg\S+ failed: custom program error: 0xb\b/,
};

/**
 * The action must fail with exactly this error. A test that only checked for
 * "some failure" would pass when the attack was built wrong.
 */
export async function refuses(
  action: Promise<unknown>,
  error: OathErrorCode | keyof typeof OTHER_ERRORS,
): Promise<void> {
  const failure = await action.then(
    () => undefined,
    (err: unknown) => err,
  );
  if (!failure) expect.fail(`Expected ${error}, but it succeeded`);
  if (!(failure instanceof SendTransactionError)) throw failure;
  const text = [failure.message, ...((failure.logs as string[]) ?? [])].join(
    "\n",
  );
  const known = OATH_IDL.errors.some(
    (e) => e.name.toLowerCase() === String(error).toLowerCase(),
  );
  if (known) expect(errorCodeIn(text), text).toBe(error);
  else expect(text).toMatch(OTHER_ERRORS[error]!);
}
