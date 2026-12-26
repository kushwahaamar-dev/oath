import type { OathAccountView } from "@oath-protocol/sdk";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Note } from "@/components/Note";
import { OwnerActions } from "@/components/OwnerActions";
import { Refresher } from "@/components/Refresher";
import { Section } from "@/components/Section";
import { Unreachable } from "@/components/Unreachable";
import { isAddress } from "@/lib/address";
import { challenge } from "@/lib/challenge";
import {
  effectiveStatus,
  type Note as NoteData,
  readNote,
  readPayments,
  readSubOaths,
} from "@/lib/chain";
import { explorerAddress, explorerTx, RPC_URL } from "@/lib/config";
import { ago, dollars, longDate, shortAddress } from "@/lib/format";
import { describe } from "@/lib/attempt-text";
import { clientId, limits } from "@/lib/sponsor-server";
import {
  spendable,
  spendableWhy,
  termRows,
  termSentences,
} from "@/lib/terms-text";

import styles from "./page.module.css";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ address: string }> };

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
  Stopped:
    "Stopped, because an oath above this one has ended. Nothing more can be paid.",
};

export default async function OathPage({ params }: Params) {
  const { address } = await params;
  if (!isAddress(address)) notFound();
  if (limits.oathPerClient.take(clientId({ headers: await headers() })) > 0) {
    return (
      <div className={styles.page}>
        <h1>That is a lot of oaths in one minute.</h1>
        <p>Wait a minute, then reload.</p>
      </div>
    );
  }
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
  const budget = spendable(oath, purse, status);
  const live = status === "Active";

  return (
    <div className={styles.page}>
      <Refresher seconds={30} />
      <header className={styles.head}>
        <h1>Oath {shortAddress(address)}</h1>
        <p className={styles.state} data-status={status}>
          {STATE_TEXT[status]}
        </p>
      </header>

      <Note
        address={address}
        status={status}
        rows={termRows(oath, names)}
        amount={dollars(budget)}
        caption={
          purse
            ? "the agent can spend now"
            : live
              ? "No purse is open for this oath yet."
              : "The purse is closed, so nothing is left to spend."
        }
      />

      {spendableWhy(oath, purse) && live ? (
        <p className={styles.why}>{spendableWhy(oath, purse)}</p>
      ) : null}

      <Section id="terms" title="The terms">
        <ul className="plain-list">
          {termSentences(oath, names).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Section>

      <Section id="parties" title="Who is who">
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
      </Section>

      <Section id="subs" title="Sub-agents">
        <Suspense fallback={<p>Reading the chain.</p>}>
          <SubAgents oath={oath} live={live} now={note.readAt} />
        </Suspense>
      </Section>

      <Section id="payments" title="Payments">
        <Suspense fallback={<p>Reading the chain.</p>}>
          <Payments address={address} />
        </Suspense>
      </Section>

      {isChild ? null : (
        <OwnerActions
          rpcUrl={RPC_URL}
          facts={{
            oath: address,
            user: oath.user.toBase58(),
            agent: oath.agent.toBase58(),
            mint: purse?.mint.toBase58() ?? null,
            active: oath.status === "Active",
          }}
        />
      )}
    </div>
  );
}

async function SubAgents({
  oath,
  live,
  now,
}: {
  oath: OathAccountView;
  live: boolean;
  now: number;
}) {
  const subs = await readSubOaths(oath).catch(() => null);
  if (!subs) return <Unreachable what="the sub-agents" />;
  if (subs.length === 0) {
    return (
      <p>
        None.{" "}
        {oath.allowedActionTypes.includes("Delegate")
          ? "The agent is allowed to hire sub-agents but has not."
          : "This oath does not let the agent hire sub-agents."}
      </p>
    );
  }
  return (
    <ul className={styles.subs}>
      {subs.map((sub) => {
        const state = effectiveStatus(sub, now, live);
        return (
          <li key={sub.oathPda.toBase58()}>
            <Link href={`/oath/${sub.oathPda.toBase58()}`}>
              {shortAddress(sub.oathPda.toBase58())}
            </Link>
            {`: ${dollars(sub.spendCap - sub.spent)} left of ${dollars(sub.spendCap)}, until ${longDate(sub.expiry)}, ${state.toLowerCase()}.`}
          </li>
        );
      })}
    </ul>
  );
}

async function Payments({ address }: { address: string }) {
  const result = await readPayments(address).catch(() => null);
  if (!result) return <Unreachable what="the payments" />;
  const now = result.readAt;
  if (result.payments.length === 0) {
    return (
      <p>
        No payments yet in the last {result.read} transactions of this oath.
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
        Read from the chain: the newest payments among the last {result.read}{" "}
        transactions of this oath.
      </p>
    </>
  );
}
