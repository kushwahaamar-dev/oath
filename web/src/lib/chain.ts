import {
  type OathAccountView,
  OathClient,
  type PurseView,
} from "@oath-protocol/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, PublicKey } from "@solana/web3.js";
import { unstable_cache } from "next/cache";

import { type Attempt, readAttempt } from "./attempts";
import { challenge } from "./challenge";
import { RPC_URL } from "./config";
import { rpcFetch } from "./rpc-fetch";

export const connection = new Connection(RPC_URL, {
  commitment: "confirmed",
  fetch: rpcFetch,
  // A page cannot wait while web3.js asks a busy node five more times. The spare node is the second try.
  disableRetryOnRateLimit: true,
});
export const client = new OathClient({ connection });

/** Keep the last answer for a few seconds so a busy page is one chain read, not many. */
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
const MAX_ENTRIES = 300;
export function remember<T>(
  key: string,
  ms: number,
  load: () => Promise<T>,
): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as Promise<T>;
  const value = load();
  cache.delete(key);
  cache.set(key, { at: Date.now(), value });
  // Maps iterate oldest first, so a flood of made-up addresses pushes out only itself.
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  value.catch(() => cache.delete(key));
  return value;
}

/** "Stopped" is an oath that is fine itself but hangs from one that has ended. */
export type EffectiveStatus = OathAccountView["status"] | "Stopped";

export interface Note {
  oath: OathAccountView;
  /** What the program would say now: a passed date or an ended parent counts, even if nobody has closed anything. */
  status: EffectiveStatus;
  purse: PurseView | null;
  /** The oath directly above this one, if this is a sub-oath. */
  parent: PublicKey | null;
  /** Unix seconds on the chain's clock when this was read. */
  readAt: number;
}

export function effectiveStatus(
  oath: OathAccountView,
  now: number,
  parentsLive = true,
): EffectiveStatus {
  if (oath.status !== "Active") return oath.status;
  if (now >= oath.expiry) return "Expired";
  return parentsLive ? "Active" : "Stopped";
}

export function readNote(address: string): Promise<Note | null> {
  return remember(`note:${address}`, 4000, async () => {
    const pda = new PublicKey(address);
    const oath = await client.fetchOath(pda);
    if (!oath) return null;
    const chain = await client.fetchChain(oath);
    const root = chain.at(-1) ?? oath;
    const purse = await client.fetchPurse(root.user, root.oathPda);
    const readAt = Math.floor(Date.now() / 1000);
    const parentsLive = chain.every(
      (above) => effectiveStatus(above, readAt) === "Active",
    );
    return {
      oath,
      status: effectiveStatus(oath, readAt, parentsLive),
      purse,
      parent: oath.parent,
      readAt,
    };
  });
}

/** The sub-oaths directly under one. The node has to search for these, so only a page that lists them asks. */
export function readSubOaths(
  oath: OathAccountView,
): Promise<OathAccountView[]> {
  if (!oath.allowedActionTypes.includes("Delegate")) return Promise.resolve([]);
  return remember(`subs:${oath.oathPda.toBase58()}`, 15_000, () =>
    client.fetchSubOaths(oath),
  );
}

const known = new Map<string, Attempt>();
const MAX_KNOWN = 1000;
/** Devnet's public node takes ten of these in ten seconds. The rest wait for the next read. */
const NEW_PER_READ = 5;

/**
 * What is on the chain stays as it is, so each transaction is read once and then
 * kept: in this server's memory, and in the host's store for the next server.
 * Unless told to `ask` the chain, it fails when nobody has kept the transaction.
 */
async function readOnce(signature: string, ask: boolean): Promise<void> {
  if (known.has(signature)) return;
  const kept = await unstable_cache(async () => {
    if (!ask) throw new Error("Nobody has read this one yet");
    const tx = await connection.getTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: "confirmed",
    });
    if (!tx) throw new Error("The node does not have it yet");
    const attempt = readAttempt(tx, challengeNames());
    return { ...attempt, amount: attempt.amount?.toString() ?? null };
  }, ["attempt", process.env.VERCEL_DEPLOYMENT_ID ?? "", signature])();
  const amount = kept.amount === null ? null : BigInt(kept.amount);
  known.set(signature, { ...kept, amount });
  if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!);
}

/** The newest transactions that touched an address, as far as they have been read. */
async function attemptsFor(
  address: PublicKey,
  limit: number,
): Promise<Attempt[]> {
  const newest = (
    await connection.getSignaturesForAddress(address, { limit })
  ).map((s) => s.signature);
  const kept = await Promise.allSettled(newest.map((s) => readOnce(s, false)));
  const unread = newest.filter((_, i) => kept[i]!.status === "rejected");
  const read = await Promise.allSettled(
    unread.slice(0, NEW_PER_READ).map((s) => readOnce(s, true)),
  );
  const attempts = newest.flatMap((s) => known.get(s) ?? []);
  // A few missing rows will come with the next read. None at all is an outage.
  const failed = read.find((r) => r.status === "rejected");
  if (failed && attempts.length === 0) throw failed.reason;
  return attempts;
}

/** Names for the addresses the challenge page knows, such as the shop. */
function challengeNames(): Record<string, string> {
  if (!challenge) return {};
  const mint = new PublicKey(challenge.mint);
  const ata = (owner: string) =>
    getAssociatedTokenAddressSync(mint, new PublicKey(owner), true).toBase58();
  return {
    [ata(challenge.shop)]: "the shop",
    [challenge.shop]: "the shop",
    [ata(challenge.thief)]: "a wallet nobody listed",
    [challenge.thief]: "a wallet nobody listed",
  };
}

/** The newest attempts on the challenge agent's money. */
export function readTally(): Promise<Attempt[]> {
  return remember("tally", 5000, async () => {
    if (!challenge) return [];
    const attempts = await attemptsFor(new PublicKey(challenge.agent), 30);
    // Setting the agent up is not an attempt on its money, so it is not counted.
    return attempts.filter((a) => a.kind !== "other");
  });
}

export function readPayments(oath: string) {
  return remember(`payments:${oath}`, 5000, async () => {
    const attempts = await attemptsFor(new PublicKey(oath), 25);
    return {
      payments: attempts.filter(
        (a) => a.kind === "pay" && a.outcome === "went through",
      ),
      /** How many of the oath's newest transactions were looked through. */
      read: attempts.length,
      readAt: Math.floor(Date.now() / 1000),
    };
  });
}
