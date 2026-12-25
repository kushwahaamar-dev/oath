import type { PurseView } from "@oath-protocol/sdk";
import { Connection, type Keypair, PublicKey } from "@solana/web3.js";

import { RPC_URL } from "./config";
import { challenge } from "./challenge";
import { rpcFetch } from "./rpc-fetch";
import { RateLimit } from "./rate-limit";
import { refillPurse } from "./refill";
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

const DAY_MS = 24 * 60 * 60_000;

export const limits = {
  perClient: new RateLimit(20, 60_000),
  everyone: new RateLimit(300, 60_000),
  shopPerClient: new RateLimit(10, 60_000),
  shopEveryone: new RateLimit(120, 60_000),
  // A signed move costs at most 15,000 lamports, so a day of nothing but moves is 0.075 SOL.
  perDay: new RateLimit(5000, DAY_MS),
  shopPerDay: new RateLimit(3000, DAY_MS),
  // Every oath page is a handful of chain reads, and the public node counts them.
  oathPerClient: new RateLimit(60, 60_000),
};

const refills = new RateLimit(1, 60_000);

/** Tops the challenge's purse up when it runs low, at most once a minute. The fee payer is also the test coin's mint. */
export async function keepPurseFull(purse: PurseView): Promise<void> {
  const printer = sponsorKeypair();
  if (!printer || !challenge || refills.take("purse") > 0) return;
  await refillPurse(
    connection,
    printer,
    new PublicKey(challenge.mint),
    purse,
  ).catch((error: unknown) => console.error("Refill failed", error));
}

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
export function clientId({ headers }: { headers: Headers }): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",");
  return (
    headers.get("x-real-ip")?.trim() || forwarded?.at(-1)?.trim() || "shared"
  );
}
