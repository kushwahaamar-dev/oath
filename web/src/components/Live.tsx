"use client";

import { createContext, type ReactNode, use, useState } from "react";

import { longDate } from "@/lib/format";
import type { Live } from "@/lib/live";
import { useWhileWatching } from "@/lib/while-watching";

import styles from "./Live.module.css";
import { Note } from "./Note";
import { Tally } from "./Tally";
import { Unreachable } from "./Unreachable";

const NOTHING: Live = { note: null, attempts: null };

const Figures = createContext({ live: NOTHING, behind: false });

/** Keeps the figures inside it fresh, starting from what the server read. */
export function LiveFigures({
  first,
  children,
}: {
  first: Live;
  children: ReactNode;
}) {
  const [live, setLive] = useState(first);
  const [behind, setBehind] = useState(false);

  useWhileWatching(
    async () => {
      const next = await fetch("/api/live")
        .then((response) => response.json() as Promise<Live>)
        .catch(() => NOTHING);
      setBehind(next.note === null);
      setLive((now) => ({
        note: next.note ?? now.note,
        attempts: next.attempts ?? now.attempts,
      }));
    },
    10,
    { atOnce: true },
  );

  return <Figures value={{ live, behind }}>{children}</Figures>;
}

/** The challenge oath as a note, and where its figures come from. */
export function LiveNote({ oath }: { oath: string }) {
  const {
    live: { note },
    behind,
  } = use(Figures);
  if (!note) return <Unreachable what="the oath and the purse" />;
  const time = new Date(note.readAt * 1000).toISOString().slice(11, 19);
  return (
    <div className={styles.block}>
      <Note
        address={oath}
        status={note.status}
        amount={note.amount}
        caption={
          note.status === "Active"
            ? "the agent can spend now"
            : "This oath has ended, so every move below is refused."
        }
        rows={note.rows}
      />
      <p className={styles.read}>
        {note.why} The purse is an ordinary token account that the owner holds.
        Read from the chain on {longDate(note.readAt)} at {time} UTC
        {behind
          ? ". Devnet has not answered this site since, so it may have changed. "
          : ", and refreshed every ten seconds. "}
        <a href={`/oath/${oath}`}>Open this oath&apos;s page</a>
      </p>
    </div>
  );
}

/** What people have tried lately. */
export function LiveTally() {
  const { note, attempts } = use(Figures).live;
  if (!attempts) return <Unreachable what="the list of attempts" />;
  const now = note?.readAt ?? attempts[0]?.time ?? 0;
  return <Tally attempts={attempts} now={now} />;
}
