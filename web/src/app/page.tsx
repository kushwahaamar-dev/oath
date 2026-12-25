import { headers } from "next/headers";
import { Suspense } from "react";

import { CodeBlock } from "@/components/CodeBlock";
import { CopyButton } from "@/components/CopyButton";
import { HowItWorks } from "@/components/HowItWorks";
import { KeyDisplay } from "@/components/KeyDisplay";
import { Moves } from "@/components/Moves";
import { Note } from "@/components/Note";
import { NotStops } from "@/components/NotStops";
import { Refresher } from "@/components/Refresher";
import { Tally } from "@/components/Tally";
import { Unreachable } from "@/components/Unreachable";
import { challenge } from "@/lib/challenge";
import { readNote } from "@/lib/chain";
import { MCP_COMMAND, RPC_URL } from "@/lib/config";
import { dollars, shortAddress } from "@/lib/format";
import { sponsorKeypair } from "@/lib/sponsor-server";
import { stealScript } from "@/lib/snippets";
import { spendable, spendableWhy, termRows } from "@/lib/terms-text";

import styles from "./page.module.css";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (!challenge) return <NotSeeded />;
  const feePayer = sponsorKeypair()?.publicKey.toBase58() ?? null;
  const incoming = await headers();
  const host = incoming.get("host") ?? "localhost";
  const site = `${incoming.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https")}://${host}`;

  return (
    <>
      <Refresher />
      <section className={styles.hero} aria-labelledby="hero-title">
        <h1 id="hero-title">
          This is an AI agent&apos;s private key. Try to steal the money.
        </h1>
        <p className={styles.lede}>
          The owner gave this agent a spending limit: one shop, a small amount
          at a time, nobody else. Move money anywhere else, or lift the limit,
          and you have beaten Oath, the program that enforces it. The dollars
          are devnet test money. The program and the limits are real.
        </p>
        <p>
          <a className={styles.cta} href="#moves-title">
            Try a move
          </a>
        </p>
        <Suspense fallback={<p className={styles.plain}>Reading the chain.</p>}>
          <HeroNote />
        </Suspense>
        <KeyDisplay secret={challenge.agentSecretKey} agent={challenge.agent} />
      </section>

      <section className={styles.section} aria-labelledby="moves-title">
        <h2 id="moves-title">Your moves</h2>
        <p className={styles.intro}>
          Each button builds a real transaction, signs it with the key above and
          sends it to devnet. Refused attempts are sent without a preflight
          check, so they land on the chain and you can read them there. The site
          adds a fee payer&apos;s signature to moves the agent signed, so the
          agent needs no SOL.
        </p>
        <noscript>
          <p className={styles.noscript}>
            The buttons need JavaScript, because your browser has to sign with
            the key. The script below does the same thing without a browser.
          </p>
        </noscript>
        <Moves challenge={challenge} rpcUrl={RPC_URL} feePayer={feePayer} />

        <div className={styles.yourWay} id="your-way">
          <h3>Do it your way</h3>
          <p>
            This script has the key, the purse and the program address filled
            in. It sends the same kind of transaction from your own machine and
            prints what the chain says. Save it as <code>steal.mts</code>.
            Change the amount or the recipient and run it again.
          </p>
          <details className={styles.script}>
            <summary>Show the whole script</summary>
            <CodeBlock
              code={stealScript(challenge, site)}
              label="Script that tries to pay from the purse"
              language="typescript"
            />
          </details>
          <CopyButton
            text={stealScript(challenge, site)}
            label="Copy the script"
          />
        </div>
      </section>

      <section className={styles.section} aria-labelledby="tally-title">
        <h2 id="tally-title">What people have tried</h2>
        <a className={styles.skipTally} href="#how-title">
          Skip the list of attempts
        </a>
        <Suspense fallback={<p className={styles.plain}>Reading the chain.</p>}>
          <Tally />
        </Suspense>
      </section>

      <section className={styles.section} aria-labelledby="how-title">
        <h2 id="how-title">Who holds what</h2>
        <Suspense fallback={<HowItWorks />}>
          <HowApproved />
        </Suspense>
      </section>

      <section className={styles.section} aria-labelledby="not-title">
        <h2 id="not-title">What it does not stop</h2>
        <NotStops agentHoldsSol />
      </section>

      <section className={styles.section} aria-labelledby="agent-title">
        <h2 id="agent-title">Put it on your agent</h2>
        <p className={styles.intro}>
          One command gives your own agent practice money on your own machine,
          under the same kind of limits.
        </p>
        <CodeBlock
          code={MCP_COMMAND}
          label="Command that adds Oath to Claude Code"
          language="shell"
        />
        <p className={styles.after}>
          <a href="/docs">Read the docs</a> for the SDK, for shops that accept
          these payments, and for every error and what to do about it. The oath
          on this page is{" "}
          <a href={`/oath/${challenge.oath}`}>
            <code>{shortAddress(challenge.oath)}</code>
          </a>
          .
        </p>
      </section>
    </>
  );
}

/** The note for the challenge oath, read from the chain. */
async function HeroNote() {
  if (!challenge) return null;
  const note = await readNote(challenge.oath).catch(() => "down" as const);
  if (note === "down") return <Unreachable what="the oath and the purse" />;
  if (note === null) {
    return (
      <p className={styles.plain}>
        The oath is not on the chain yet. Run the seed script, then reload.
      </p>
    );
  }
  const why = spendableWhy(note.oath, note.purse);
  return (
    <div className={styles.noteBlock}>
      <Note
        address={challenge.oath}
        status={note.status}
        amount={dollars(spendable(note.oath, note.purse, note.status))}
        caption={
          note.status === "Active"
            ? "the agent can spend now"
            : "This oath has ended, so every move below is refused."
        }
        rows={termRows(note.oath, { [challenge.shop]: "the shop" })}
      />
      <p className={styles.read}>
        {why && note.status === "Active" ? `${why} ` : null}The purse is an
        ordinary token account that the owner holds. Read from the chain at{" "}
        {new Date(note.readAt * 1000).toISOString().slice(11, 19)} UTC, and
        refreshed every few seconds.{" "}
        <a href={`/oath/${challenge.oath}`}>Open this oath&apos;s page</a>
      </p>
    </div>
  );
}

async function HowApproved() {
  const note = challenge
    ? await readNote(challenge.oath).catch(() => null)
    : null;
  return (
    <HowItWorks
      approved={note?.purse ? dollars(note.purse.approved) : undefined}
    />
  );
}

function NotSeeded() {
  return (
    <section className={styles.hero}>
      <h1>The challenge has not been set up on this chain yet.</h1>
      <p className={styles.lede}>
        Run{" "}
        <code>
          npx tsx scripts/seed-challenge.ts --rpc &lt;url&gt; --owner
          &lt;keypair.json&gt;
        </code>{" "}
        from the repository root. It creates the test dollars, the agent, the
        oath and the purse, and writes <code>web/src/challenge.json</code>. Then
        rebuild.
      </p>
    </section>
  );
}
