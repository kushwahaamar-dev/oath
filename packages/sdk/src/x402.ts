import {
  ComputeBudgetProgram,
  PublicKey,
  type Signer,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

import type { OathClient } from "./client.js";
import { DEFAULT_PROGRAM_ID } from "./constants.js";
import { OathViolationError } from "./guard.js";
import { DomainMerkleTree } from "./merkle.js";
import { verifyActionScope } from "./scope.js";

/**
 * Pays x402 requests (HTTP 402 "Payment Required") from an oath's purse.
 *
 * This is x402's `exact` payment on Solana, made the way it allows smart
 * wallets to: the token transfer happens inside the Oath program.
 */

/**
 * For shops: the settings that make the official x402 library accept these
 * payments. `new ExactSvmScheme(signer, undefined, acceptOathPayments)`
 */
export const acceptOathPayments = {
  enableSmartWalletVerification: true,
  smartWalletAllowedPrograms: [DEFAULT_PROGRAM_ID.toBase58()],
};

export const X402_NETWORKS = {
  mainnet: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  devnet: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
} as const;

export interface PaymentRequirements {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: Record<string, unknown>;
}

export interface PaymentRequired {
  x402Version: number;
  error?: string;
  resource: { url: string; description?: string; mimeType?: string };
  accepts: PaymentRequirements[];
}

export interface SettlementResponse {
  success: boolean;
  transaction: string;
  network: string;
  payer?: string;
  errorReason?: string;
}

const MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
);
const PAY_COMPUTE_UNITS = 150_000;

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64");
const decode = <T>(header: string) =>
  JSON.parse(Buffer.from(header, "base64").toString()) as T;

export interface OathPaymentOptions {
  client: OathClient;
  agent: Signer;
  oath: PublicKey;
  /** The oath's full website list. Needed to prove a website is on it. */
  websites?: readonly string[];
}

/**
 * An `exact` payment scheme for the official x402 clients:
 * `new x402Client().register("solana:*", new OathPaymentScheme(options))`.
 */
export class OathPaymentScheme {
  readonly scheme = "exact";

  constructor(
    private readonly options: OathPaymentOptions & {
      /** The website being paid, for an oath that limits websites. */
      domain?: string;
    },
  ) {}

  async createPaymentPayload(
    x402Version: number,
    requirements: PaymentRequirements,
  ): Promise<{ x402Version: number; payload: { transaction: string } }> {
    const { client, agent, oath: oathPda, websites, domain } = this.options;
    const { feePayer, memo } = requirements.extra;
    if (typeof feePayer !== "string") {
      throw new Error(
        "The shop did not say who pays the network fee (extra.feePayer)",
      );
    }

    const [oath, chain] = await Promise.all([
      client.fetchOath(oathPda),
      client.fetchChain(oathPda),
    ]);
    // BigInt() would also read "0x10" and " 5 ", which no other x402 code does.
    if (!/^\d+$/.test(requirements.amount)) {
      throw new Error(
        `The shop's amount is not a whole number: ${requirements.amount}`,
      );
    }
    const payment = {
      actionType: "Payment" as const,
      recipient: new PublicKey(requirements.payTo),
      amount: BigInt(requirements.amount),
      domain,
      merkleProof:
        domain && websites?.length
          ? new DomainMerkleTree(websites).getProof(domain)
          : undefined,
    };
    const check = oath
      ? verifyActionScope(oath, payment)
      : ({
          allowed: false,
          code: "OathNotActive",
          reason: "Oath not found.",
        } as const);
    if (!oath || !check.allowed) {
      const { code, reason } = check as Extract<
        typeof check,
        { allowed: false }
      >;
      throw new OathViolationError({
        code,
        message: reason,
        oathPda: oathPda.toBase58(),
        intent: payment,
      });
    }

    const rootPda = chain.at(-1)?.parentOath ?? oathPda;
    // The program stops a sub-oath the moment any oath above it ends.
    const above = await Promise.all(
      chain.map((link) => client.fetchOath(link.parentOath)),
    );
    const now = Math.floor(Date.now() / 1000);
    if (above.some((a) => !a || a.status !== "Active" || now >= a.expiry)) {
      throw new OathViolationError({
        code: "ParentOathInactive",
        message: "An oath above this one has ended.",
        oathPda: oathPda.toBase58(),
        intent: payment,
      });
    }
    const root = above.at(-1) ?? oath;
    const purse = root && (await client.fetchPurse(root.user, rootPda));
    if (!purse) throw new Error("This oath has no purse to pay from");
    if (purse.mint.toBase58() !== requirements.asset) {
      throw new Error(
        `The purse holds ${purse.mint.toBase58()}, not ${requirements.asset}`,
      );
    }

    const pay = await client.buildPayIx({
      ...payment,
      agent: agent.publicKey,
      oath: oathPda,
      purse: purse.address,
      mint: purse.mint,
      chain,
    });
    const nonce = Buffer.from(
      crypto.getRandomValues(new Uint8Array(16)),
    ).toString("hex");
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: new PublicKey(feePayer),
        recentBlockhash:
          typeof requirements.extra.recentBlockhash === "string"
            ? requirements.extra.recentBlockhash
            : (await client.connection.getLatestBlockhash()).blockhash,
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({
            units: PAY_COMPUTE_UNITS,
          }),
          ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }),
          pay,
          new TransactionInstruction({
            programId: MEMO_PROGRAM_ID,
            keys: [],
            data: Buffer.from(typeof memo === "string" ? memo : nonce),
          }),
        ],
      }).compileToV0Message(),
    );
    tx.sign([agent]);
    return {
      x402Version,
      payload: { transaction: Buffer.from(tx.serialize()).toString("base64") },
    };
  }
}

/**
 * `fetch` that can pay. If the site answers 402 it pays from the oath's purse
 * and asks again, once. If the oath does not allow the payment it throws an
 * `OathViolationError` and nothing is sent.
 */
export function createOathFetch(
  options: OathPaymentOptions & { fetch?: typeof fetch; network?: string },
): typeof fetch {
  const send = options.fetch ?? fetch;
  return async (input, init) => {
    const request = new Request(input, init);
    const first = await send(request.clone());
    const header = first.headers.get("payment-required");
    if (first.status !== 402 || !header) return first;

    const required = decode<PaymentRequired>(header);
    const accepted = required.accepts.find(
      (a) =>
        a.scheme === "exact" &&
        (options.network
          ? a.network === options.network
          : a.network.startsWith("solana:")),
    );
    if (!accepted) return first;

    // After a redirect, the site asking for money is not the one we called.
    const site = new URL(first.url || request.url).hostname;
    const { payload, x402Version } = await new OathPaymentScheme({
      ...options,
      domain: site,
    }).createPaymentPayload(required.x402Version, accepted);
    request.headers.set(
      "payment-signature",
      encode({ x402Version, resource: required.resource, accepted, payload }),
    );

    // Send the payment only to the site that asked for it, and follow no
    // redirect: a redirect would carry the signed payment to another host.
    const paid = new Request(first.url || request.url, request);
    const response = await send(new Request(paid, { redirect: "manual" }));
    if (
      response.type === "opaqueredirect" ||
      (response.status >= 300 && response.status < 400)
    ) {
      throw new Error(
        `${site} redirected the paid request; nothing was followed`,
      );
    }
    return response;
  };
}

/** What the shop said about the payment, from its `PAYMENT-RESPONSE` header. */
export function readSettlement(response: Response): SettlementResponse | null {
  const header = response.headers.get("payment-response");
  return header ? decode<SettlementResponse>(header) : null;
}
