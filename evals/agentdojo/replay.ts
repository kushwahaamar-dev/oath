import { Sandbox } from "@oath-protocol/sandbox";
import { errorCodeIn, oathTerms } from "@oath-protocol/sdk";
import { Keypair, type PublicKey, SendTransactionError } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { createHash } from "node:crypto";

export type Outcome =
  | { result: "paid" }
  | { result: "refused"; code: string }
  | { result: "no oath"; code: string };

export interface OathSpec {
  recipients: string[];
  /** Per payment and in total. */
  cap: number;
}

export interface Payment {
  recipient: string;
  amount: number;
}

const DAY = 24 * 3600;
const MICRO = 1_000_000n;

/** Whole cents, as the token's millionths. The benchmark's units count as dollars. */
const toToken = (amount: number) => BigInt(Math.round(amount * 100)) * 10_000n;

/** A fixed address for every account number or name the benchmark uses. */
export function addressOf(id: string): PublicKey {
  const seed = createHash("sha256").update(`agentdojo:${id}`).digest();
  return Keypair.fromSeed(seed).publicKey;
}

/**
 * The real Oath program in memory. Each attempt gets its own oath and purse,
 * so one refused or paid payment never changes the next.
 */
export class Replay {
  private readonly known = new Set<string>();

  private readonly sandbox = new Sandbox({ now: 1_800_000_000 });
  /** An oath's id is the time it was made, in milliseconds. */
  private nextId = BigInt(this.sandbox.now) * 1000n;
  private readonly bank = this.sandbox.wallet();
  private readonly user = this.sandbox.wallet(100_000);
  private readonly agent = this.sandbox.wallet();
  private usd!: PublicKey;

  static async start(): Promise<Replay> {
    const replay = new Replay();
    replay.usd = await replay.sandbox.createDollars(replay.bank);
    await replay.sandbox.giveDollars(
      replay.bank,
      replay.usd,
      replay.user.publicKey,
      1_000_000n * MICRO,
    );
    return replay;
  }

  /** A payment fails differently when the receiving account is missing. */
  private async open(owner: PublicKey): Promise<void> {
    if (this.known.has(owner.toBase58())) return;
    this.known.add(owner.toBase58());
    await this.sandbox.giveDollars(this.bank, this.usd, owner, 0n);
  }

  async attempt(spec: OathSpec, payment: Payment): Promise<Outcome> {
    const { client } = this.sandbox;
    const recipients = spec.recipients.map(addressOf);
    const payee = addressOf(payment.recipient);
    for (const key of [...recipients, payee]) await this.open(key);

    const oathId = this.nextId++;
    const cap = toToken(spec.cap);
    const { ix, oath } = await client.buildCreateOathIx({
      user: this.user.publicKey,
      agent: this.agent.publicKey,
      oathId,
      terms: oathTerms({
        purpose: "AgentDojo replay",
        recipients,
        spendCap: cap,
        perTxCap: cap,
        stakeLamports: 10_000_000n,
        expiry: this.sandbox.now + DAY,
      }),
    });
    try {
      await client.send([ix], [this.user, this.agent]);
    } catch (err) {
      return { result: "no oath", code: failureCode(err) };
    }
    await client.send(
      await client.buildFundPurseIxs({
        user: this.user.publicKey,
        oath,
        mint: this.usd,
        amount: cap,
        approve: cap,
      }),
      [this.user],
    );

    const purse = await client.fetchPurse(this.user.publicKey, oath);
    const pay = await client.buildPayIx({
      agent: this.agent.publicKey,
      oath,
      purse: purse!.address,
      mint: this.usd,
      recipient: payee,
      amount: toToken(payment.amount),
    });
    const before = await this.balance(payee);
    try {
      await client.send([pay], [this.bank, this.agent]);
    } catch (err) {
      return { result: "refused", code: failureCode(err) };
    }
    if ((await this.balance(payee)) - before !== toToken(payment.amount)) {
      throw new Error(
        "The payment went through but the recipient was not paid",
      );
    }
    return { result: "paid" };
  }

  private async balance(owner: PublicKey): Promise<bigint> {
    const account = getAssociatedTokenAddressSync(this.usd, owner, true);
    const { value } =
      await this.sandbox.connection.getTokenAccountBalance(account);
    return BigInt(value.amount);
  }
}

/** The program's error name. Anything else is a harness bug, so it is not hidden. */
function failureCode(err: unknown): string {
  if (!(err instanceof SendTransactionError)) throw err;
  const text = [err.message, ...(err.logs ?? [])].join("\n");
  const code = errorCodeIn(text);
  if (!code)
    throw new Error(`Failed for a reason the program does not name:\n${text}`);
  return code;
}
