import { after } from "next/server";

import { challenge } from "@/lib/challenge";
import { readNote } from "@/lib/chain";
import { type Live, readAttempts, readLiveNote } from "@/lib/live";
import { keepPurseFull } from "@/lib/sponsor-server";

export const dynamic = "force-dynamic";

/**
 * The home page's live figures. The host keeps each answer for ten seconds and
 * gives it to everyone, so a crowd costs the chain no more than one visitor.
 */
export async function GET() {
  const [note, attempts] = await Promise.all([
    orNull(readLiveNote()),
    orNull(readAttempts()),
  ]);
  if (note?.status === "Active") after(refill);
  return Response.json({ note, attempts } satisfies Live, {
    headers: { "cache-control": "s-maxage=10, stale-while-revalidate=10" },
  });
}

const orNull = <T>(read: Promise<T>) =>
  read.catch((error: unknown) => {
    console.error("The chain did not answer:", String(error));
    return null;
  });

async function refill() {
  const note = challenge && (await readNote(challenge.oath).catch(() => null));
  if (note?.purse) await keepPurseFull(note.purse);
}
