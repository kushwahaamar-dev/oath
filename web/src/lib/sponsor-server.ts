import { Connection, type Keypair, PublicKey } from "@solana/web3.js";

import { RPC_URL } from "./config";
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

const connection = new Connection(RPC_URL, "confirmed");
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
};

export const sponsorDeps = (): SponsorDeps => ({
  sponsor: sponsorKeypair(),
  balance,
  perClient: limits.perClient,
  everyone: limits.everyone,
});

/** Who is asking, as far as the platform tells us. */
export function clientId(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
  );
}
