import type { Keypair, PublicKey } from "@solana/web3.js";

import type { RateLimit } from "./rate-limit";
import {
  MIN_SPONSOR_LAMPORTS,
  readTransaction,
  REFUSAL_TEXT,
  refusalFor,
} from "./sponsor";

export interface SponsorDeps {
  /** Null when the server has no fee payer key. */
  sponsor: Keypair | null;
  balance: (address: string) => Promise<number>;
  /** The challenge agent: every transaction we sign must be one of its moves. */
  agent: PublicKey;
  perClient: RateLimit;
  everyone: RateLimit;
  /** A ceiling on a whole day of signing, so a patient script cannot drain the fee payer. */
  perDay: RateLimit;
}

const MAX_BODY = 8000;

const json = (body: unknown, status: number, headers?: HeadersInit) =>
  Response.json(body, { status, headers });

const limited = (wait: number) =>
  json(
    { error: "rate-limited", retryAfterSeconds: Math.ceil(wait / 1000) },
    429,
    { "retry-after": String(Math.ceil(wait / 1000)) },
  );

/** The JSON body, or null if it is not JSON or is larger than any move needs. */
async function readBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY)
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * Adds the fee payer's signature to a transaction the browser built and the
 * agent already signed. It signs only what `refusalFor` accepts.
 */
export async function handleSponsor(
  request: Request,
  { sponsor, balance, agent, perClient, everyone, perDay }: SponsorDeps,
  clientId: string,
): Promise<Response> {
  const own = perClient.take(clientId);
  if (own > 0) return limited(own);

  const body = await readBody(request);
  const tx = readTransaction(
    typeof body === "object" && body !== null
      ? (body as { transaction?: unknown }).transaction
      : null,
  );
  if (!tx) return json({ error: "bad-request" }, 400);
  if (!sponsor) return json({ error: "no-fee-payer" }, 503);

  const refusal = refusalFor(tx, sponsor.publicKey, agent);
  if (refusal) {
    return json(
      { error: "refused", reason: refusal, message: REFUSAL_TEXT[refusal] },
      422,
    );
  }

  // Only transactions we would sign spend the shared budgets, so junk from one
  // client cannot use up what everyone else gets.
  const shared = Math.max(everyone.take("all"), perDay.take("all"));
  if (shared > 0) return limited(shared);

  // Only so that an empty fee payer can say it is empty. A node too busy to
  // answer this may still take the transaction.
  const lamports = await balance(sponsor.publicKey.toBase58()).catch(
    () => null,
  );
  if (lamports !== null && lamports < MIN_SPONSOR_LAMPORTS) {
    return json(
      { error: "fee-payer-empty", feePayer: sponsor.publicKey.toBase58() },
      503,
    );
  }

  tx.sign([sponsor]);
  return json(
    { transaction: Buffer.from(tx.serialize()).toString("base64") },
    200,
  );
}
