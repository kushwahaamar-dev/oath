import { PublicKey } from "@solana/web3.js";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Note } from "@/components/Note";
import { OwnerActions } from "@/components/OwnerActions";
import { Refresher } from "@/components/Refresher";
import { Unreachable } from "@/components/Unreachable";
import { challenge } from "@/lib/challenge";
import { type Note as NoteData, readNote, readPayments } from "@/lib/chain";
import { explorerAddress, explorerTx, RPC_URL } from "@/lib/config";
import { ago, dollars, longDate, shortAddress } from "@/lib/format";
import { describe } from "@/lib/attempt-text";
import { termSentences } from "@/lib/terms-text";

import styles from "./page.module.css";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ address: string }> };

const isAddress = (text: string) => {
  try {
    return new PublicKey(text).toBase58() === text;
  } catch {
    return false;
  }
};

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { address } = await params;
  if (!isAddress(address)) return {};
  return {
    title: `Oath ${shortAddress(address)}`,
    description:
      "An oath on Solana: what an AI agent may pay, how much, and until when.",
    icons: { icon: `/oath/${address}/rosette.svg?icon` },
  };
}

const STATE_TEXT: Record<string, string> = {
  Active: "Active. The agent can pay within the terms below.",
  Expired:
    "Expired. The end date has passed, so nothing more can be paid, even though nobody has closed it yet.",
  Revoked: "Ended by its owner. Nothing more can be paid.",
  Fulfilled: "Marked done by its owner. Nothing more can be paid.",
  Slashed:
    "Ended after the judge ruled against the agent. Nothing more can be paid.",
};

export default async function OathPage({ params }: Params) {
  const { address } = await params;
  if (!isAddress(address)) notFound();
  const note = await readNote(address).catch(() => "down" as const);
  if (note === "down") {
    return (
      <div className={styles.page}>
        <h1>Oath {shortAddress(address)}</h1>
        <Unreachable what="this oath" />
        <Refresher />
      </div>
    );
  }
  if (!note) notFound();
  return <Read address={address} note={note} />;
}

function Read({ address, note }: { address: string; note: NoteData }) {
  const { oath, purse, status } = note;
  const isChild = note.parent !== null;
  const names = challenge ? { [challenge.shop]: "the shop" } : {};
  const left = oath.spendCap - oath.spent;
  const budget = isChild ? left : (purse?.balance ?? 0n);
  const live = oath.status === "Active";

  return (
    <div className={styles.page}>
      <Refresher seconds={15} />
      <header className={styles.head}>
        <h1>Oath {shortAddress(address)}</h1>
        <p className={styles.state} data-status={status}>
          {STATE_TEXT[status]}
        </p>
      </header>

      <Note
        address={address}
        status={status}
        amount={dollars(budget)}
        caption={
          isChild
            ? "left in this sub-oath's budget."
            : purse
              ? "in the purse, owned by the user who made this oath."
              : live
                ? "No purse is open for this oath yet."
                : "The purse is closed, so nothing is left to spend."
        }
      >
        <p className={styles.spent}>
          {dollars(oath.spent)} spent of {dollars(oath.spendCap)}.{" "}
          {isChild || !purse
            ? ""
            : `The purse's owner has approved ${dollars(purse?.approved ?? 0n)} for it to spend.`}
        </p>
      </Note>

      <section className={styles.block} aria-labelledby="terms">
        <h2 id="terms">The terms</h2>
        <ul className="plain-list">
          {termSentences(oath, names).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      <section className={styles.block} aria-labelledby="parties">
        <h2 id="parties">Who is who</h2>
        <dl className={styles.parties}>
          <div>
            <dt>Owner</dt>
            <dd>
              <a
                href={explorerAddress(oath.user.toBase58())}
                target="_blank"
                rel="noreferrer"
              >
                {oath.user.toBase58()}
              </a>
            </dd>
          </div>
          <div>
            <dt>Agent</dt>
            <dd>
              <a
                href={explorerAddress(oath.agent.toBase58())}
                target="_blank"
                rel="noreferrer"
              >
                {oath.agent.toBase58()}
              </a>
            </dd>
          </div>
          {note.parent ? (
            <div>
              <dt>Sub-oath of</dt>
              <dd>
                <Link href={`/oath/${note.parent.toBase58()}`}>
                  {note.parent.toBase58()}
                </Link>
              </dd>
            </div>
          ) : null}
          {purse ? (
            <div>
              <dt>Purse</dt>
              <dd>
                <a
                  href={explorerAddress(purse.address.toBase58())}
                  target="_blank"
                  rel="noreferrer"
                >
                  {purse.address.toBase58()}
                </a>
              </dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section className={styles.block} aria-labelledby="subs">
        <h2 id="subs">Sub-agents</h2>
        {note.children.length === 0 ? (
          <p>
            None.{" "}
            {oath.allowedActionTypes.includes("Delegate")
              ? "The agent is allowed to hire sub-agents but has not."
              : "This oath does not let the agent hire sub-agents."}
          </p>
        ) : (
          <ul className={styles.subs}>
            {note.children.map(({ link, oath: child }) => (
              <li key={link.childOath.toBase58()}>
                <Link href={`/oath/${link.childOath.toBase58()}`}>
                  {shortAddress(link.childOath.toBase58())}
                </Link>
                {child
                  ? `: ${dollars(child.spendCap - child.spent)} left of ${dollars(child.spendCap)}, until ${longDate(child.expiry)}, ${child.status === "Active" ? "active" : child.status.toLowerCase()}.`
                  : ": no longer on the chain."}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.block} aria-labelledby="payments">
        <h2 id="payments">Payments</h2>
        <Suspense fallback={<p>Reading the chain.</p>}>
          <Payments address={address} />
        </Suspense>
      </section>

      {isChild ? null : (
        <OwnerActions
          rpcUrl={RPC_URL}
          facts={{
            oath: address,
            user: oath.user.toBase58(),
            agent: oath.agent.toBase58(),
            mint: purse?.mint.toBase58() ?? null,
            active: live,
          }}
        />
      )}
    </div>
  );
}

async function Payments({ address }: { address: string }) {
  const result = await readPayments(address).catch(() => null);
  if (!result) return <Unreachable what="the payments" />;
  const now = result.readAt;
  if (result.payments.length === 0) {
    return (
      <p>
        No payments yet in the last {result.counted.toLocaleString("en-US")}{" "}
        transactions of this oath.
      </p>
    );
  }
  return (
    <>
      <ol className={styles.payments}>
        {result.payments.map((p) => (
          <li key={p.signature}>
            <span>{p.time ? ago(p.time, now) : "a moment ago"}</span>
            <span>{describe(p, dollars)}</span>
            <a href={explorerTx(p.signature)} target="_blank" rel="noreferrer">
              Transaction
              <span className="visually-hidden">
                {" "}
                {p.signature.slice(0, 8)}
              </span>
            </a>
          </li>
        ))}
      </ol>
      <p className={styles.note}>
        Read from the chain: the newest payments among the last{" "}
        {result.counted.toLocaleString("en-US")} transactions of this oath.
      </p>
    </>
  );
}
