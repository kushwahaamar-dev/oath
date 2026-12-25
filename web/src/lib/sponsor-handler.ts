import type { Keypair } from "@solana/web3.js";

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
  perClient: RateLimit;
  everyone: RateLimit;
}

const json = (body: unknown, status: number, headers?: HeadersInit) =>
  Response.json(body, { status, headers });

/**
 * Adds the fee payer's signature to a transaction the browser built and the
 * agent already signed. It signs only what `refusalFor` accepts.
 */
export async function handleSponsor(
  request: Request,
  { sponsor, balance, perClient, everyone }: SponsorDeps,
  clientId: string,
): Promise<Response> {
  const body: unknown = await request.json().catch(() => null);
  const tx = readTransaction(
    typeof body === "object" && body !== null
      ? (body as { transaction?: unknown }).transaction
      : null,
  );
  if (!tx) return json({ error: "bad-request" }, 400);
  if (!sponsor) return json({ error: "no-fee-payer" }, 503);

  const wait = Math.max(perClient.take(clientId), everyone.take("all"));
  if (wait > 0) {
    return json(
      { error: "rate-limited", retryAfterSeconds: Math.ceil(wait / 1000) },
      429,
      {
        "retry-after": String(Math.ceil(wait / 1000)),
      },
    );
  }

  const refusal = refusalFor(tx, sponsor.publicKey);
  if (refusal) {
    return json(
      { error: "refused", reason: refusal, message: REFUSAL_TEXT[refusal] },
      422,
    );
  }

  let lamports: number;
  try {
    lamports = await balance(sponsor.publicKey.toBase58());
  } catch {
    return json({ error: "devnet-unreachable" }, 503);
  }
  if (lamports < MIN_SPONSOR_LAMPORTS) {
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
