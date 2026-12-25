import { Connection, type Keypair, PublicKey } from "@solana/web3.js";

import { RPC_URL } from "./config";
import { challenge } from "./challenge";
import { rpcFetch } from "./rpc-fetch";
import { RateLimit } from "./rate-limit";
import { parseKeypair } from "./sponsor";
import type { SponsorDeps } from "./sponsor-handler";

let keypair: Keypair | null | undefined;

/** The fee payer, from SPONSOR_SECRET_KEY, or null when the site has none. */
export function sponsorKeypair(): Keypair | null {
  if (keypair === undefined) {
    const secret = process.env.SPONSOR_SECRET_KEY;
    keypair = secret ? parseKeypair(secret) : null;
  }
  return keypair;
}

const connection = new Connection(RPC_URL, {
  commitment: "confirmed",
  fetch: rpcFetch,
});
const cached = new Map<string, { at: number; lamports: number }>();

/** One balance read every few seconds, however many people are asking. */
async function balance(address: string): Promise<number> {
  const hit = cached.get(address);
  if (hit && Date.now() - hit.at < 8000) return hit.lamports;
  const lamports = await connection.getBalance(new PublicKey(address));
  cached.set(address, { at: Date.now(), lamports });
  return lamports;
}

export const limits = {
  perClient: new RateLimit(20, 60_000),
  everyone: new RateLimit(300, 60_000),
  shopPerClient: new RateLimit(10, 60_000),
  shopEveryone: new RateLimit(120, 60_000),
  // About 1,000 signed transactions is a few SOL of headroom at the fee payer's usual fee.
  perDay: new RateLimit(5000, 24 * 60 * 60_000),
};

export const sponsorDeps = (): SponsorDeps => ({
  sponsor: sponsorKeypair(),
  balance,
  agent: new PublicKey(challenge?.agent ?? PublicKey.default),
  perClient: limits.perClient,
  everyone: limits.everyone,
  perDay: limits.perDay,
});

/**
 * Who is asking. A caller can write anything into x-forwarded-for, so only the
 * last entry is believed: the one the nearest proxy added. Vercel also sets
 * x-real-ip. With neither header everyone shares one bucket, which is safe if
 * strict.
 */
export function clientId(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",");
  return (
    request.headers.get("x-real-ip")?.trim() ||
    forwarded?.at(-1)?.trim() ||
    "shared"
  );
}
