import { describe } from "./attempt-text";
import { challenge } from "./challenge";
import { type EffectiveStatus, readNote, readTally } from "./chain";
import { dollars } from "./format";
import { spendable, spendableWhy, termRows } from "./terms-text";

/** The challenge oath's figures, ready to show. */
export interface LiveNote {
  /** Unix seconds when the chain was read. */
  readAt: number;
  status: EffectiveStatus;
  amount: string;
  why: string | null;
  rows: { label: string; value: string }[];
}

export interface LiveAttempt {
  signature: string;
  time: number | null;
  what: string;
  refused: boolean;
  /** Why it was refused, in words and as the program names it. */
  said: string | null;
  error: string | null;
}

/** Everything on the home page that changes. Null is what the chain did not answer. */
export interface Live {
  note: LiveNote | null;
  attempts: LiveAttempt[] | null;
}

export async function readLiveNote(): Promise<LiveNote> {
  const note = challenge && (await readNote(challenge.oath));
  if (!note) {
    throw new Error(
      "The challenge oath is not on this chain. Run scripts/seed-challenge.ts, then build again.",
    );
  }
  const { oath, purse, status, readAt } = note;
  return {
    readAt,
    status,
    amount: dollars(spendable(oath, purse, status)),
    why: status === "Active" ? spendableWhy(oath, purse) : null,
    rows: termRows(oath, { [challenge!.shop]: "the shop" }),
  };
}

export async function readAttempts(): Promise<LiveAttempt[]> {
  return (await readTally()).map((a) => ({
    signature: a.signature,
    time: a.time,
    what: describe(a, dollars),
    refused: a.outcome === "refused",
    said: a.said,
    error: a.error,
  }));
}

/**
 * For the page that everyone shares. When the chain does not answer, the error
 * goes on to Next, which then keeps the last good copy of the page. While
 * building, and in development, there is no such copy, so it is null.
 */
export async function orLastCopy<T>(read: Promise<T>): Promise<T | null> {
  const hasLastCopy =
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build";
  return hasLastCopy ? read : read.catch(() => null);
}
