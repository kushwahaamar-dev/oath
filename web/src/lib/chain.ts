import {
  type OathAccountView,
  OathClient,
  type PurseView,
} from "@oath-protocol/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, PublicKey } from "@solana/web3.js";

import { type Attempt, readAttempt } from "./attempts";
import { challenge } from "./challenge";
import { RPC_URL } from "./config";
import { rpcFetch } from "./rpc-fetch";

export const connection = new Connection(RPC_URL, {
  commitment: "confirmed",
  fetch: rpcFetch,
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
  /** The sub-oaths directly under this one. */
  children: OathAccountView[];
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
    const [chain, children] = await Promise.all([
      client.fetchChain(oath),
      client.fetchSubOaths(oath),
    ]);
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
      children,
      readAt,
    };
  });
}

async function attemptsFor(
  address: PublicKey,
  limit: number,
  names: Record<string, string>,
): Promise<{
  attempts: Attempt[];
  counted: number;
  refused: number;
  readAt: number;
}> {
  const signatures = await connection.getSignaturesForAddress(address, {
    limit: 1000,
  });
  const newest = signatures.slice(0, limit);
  const txs = await Promise.all(
    chunks(
      newest.map((s) => s.signature),
      10,
    ).map((batch) =>
      connection.getTransactions(batch, {
        maxSupportedTransactionVersion: 0,
        commitment: "confirmed",
      }),
    ),
  );
  return {
    attempts: txs
      .flat()
      .filter((tx) => tx !== null)
      .map((tx) => readAttempt(tx, names)),
    counted: signatures.length,
    refused: signatures.filter((s) => s.err !== null).length,
    readAt: Math.floor(Date.now() / 1000),
  };
}

const chunks = <T>(items: T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );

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

export function readTally() {
  return remember("tally", 5000, async () => {
    if (!challenge) return null;
    const { attempts, readAt } = await attemptsFor(
      new PublicKey(challenge.agent),
      40,
      challengeNames(),
    );
    // Setting the agent up is not an attempt on its money, so it is not counted.
    return { attempts: attempts.filter((a) => a.kind !== "other"), readAt };
  });
}

export function readPayments(oath: string) {
  return remember(`payments:${oath}`, 5000, async () => {
    const { attempts, counted, readAt } = await attemptsFor(
      new PublicKey(oath),
      25,
      challengeNames(),
    );
    return {
      payments: attempts.filter(
        (a) => a.kind === "pay" && a.outcome === "went through",
      ),
      counted,
      readAt,
    };
  });
}
