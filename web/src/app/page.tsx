import { headers } from "next/headers";
import { Suspense } from "react";

import { CodeBlock } from "@/components/CodeBlock";
import { CopyButton } from "@/components/CopyButton";
import { HowItWorks } from "@/components/HowItWorks";
import { KeyDisplay } from "@/components/KeyDisplay";
import { Moves } from "@/components/Moves";
import { Note } from "@/components/Note";
import { NotStops } from "@/components/NotStops";
import { Ribbon } from "@/components/Ribbon";
import { Refresher } from "@/components/Refresher";
import { Tally } from "@/components/Tally";
import { Unreachable } from "@/components/Unreachable";
import { challenge } from "@/lib/challenge";
import { readNote } from "@/lib/chain";
import { MCP_COMMAND, RPC_URL } from "@/lib/config";
import { dollars, longDate, shortAddress } from "@/lib/format";
import { sponsorKeypair } from "@/lib/sponsor-server";
import { stealScript } from "@/lib/snippets";
import { spendable, termRows } from "@/lib/terms-text";

import styles from "./page.module.css";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (!challenge) return <NotSeeded />;
  const feePayer = sponsorKeypair()?.publicKey.toBase58() ?? null;
  const incoming = await headers();
  const host = incoming.get("host") ?? "localhost";
  const site = `${incoming.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https")}://${host}`;
  const note = await readNote(challenge.oath).catch(() => "down" as const);

  return (
    <>
      <Refresher />
      <div className={styles.band} aria-hidden="true">
        <Ribbon address={challenge.oath} side="top" />
      </div>
      <section className={styles.hero}>
        <h1>This is an AI agent&apos;s private key. Try to steal the money.</h1>
        <KeyDisplay secret={challenge.agentSecretKey} agent={challenge.agent} />
        <p className={styles.lede}>
          {note && note !== "down" ? (
            <>
              The agent may ask the program to pay one shop, at most{" "}
              {dollars(note.oath.perTxCap)} a time, until{" "}
              {longDate(note.oath.expiry)}.{" "}
            </>
          ) : (
            <>
              The agent may ask the program to pay one shop, a small amount at a
              time.{" "}
            </>
          )}
          It cannot pay anyone else, raise its own limits or end the oath. Only
          the owner of the purse can do that, and nobody on this page is the
          owner. The dollars are test money on Solana&apos;s devnet. The program
          and the limits are real.
        </p>
      </section>

      <section className={styles.section} aria-labelledby="note-title">
        <h2 id="note-title">The money you are after</h2>
        {note === "down" ? (
          <Unreachable what="the oath and the purse" />
        ) : note === null ? (
          <p className={styles.plain}>
            The oath is not on the chain yet. Run the seed script, then reload.
          </p>
        ) : (
          <>
            <Note
              address={challenge.oath}
              status={note.status}
              amount={dollars(spendable(note.oath, note.purse))}
              caption={
                note.status === "Active" ? (
                  <>
                    left for the agent to spend, at most{" "}
                    {dollars(note.oath.perTxCap)} a payment. The purse is the
                    real ceiling.
                  </>
                ) : (
                  <>This oath has ended, so every move below is refused.</>
                )
              }
              rows={termRows(note.oath, note.purse, {
                [challenge.shop]: "the shop",
              })}
            />
            <p className={styles.read}>
              Read from the chain at{" "}
              {new Date(note.readAt * 1000).toISOString().slice(11, 19)} UTC.
              The page refreshes itself every few seconds.{" "}
              <a href={`/oath/${challenge.oath}`}>Open this oath&apos;s page</a>
            </p>
          </>
        )}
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
        <Moves challenge={challenge} rpcUrl={RPC_URL} feePayer={feePayer} />
        <noscript>
          <p className={styles.noscript}>
            The buttons need JavaScript, because your browser has to sign with
            the key. The script below does the same thing without a browser.
          </p>
        </noscript>

        <div className={styles.yourWay} id="your-way">
          <h3>Do it your way</h3>
          <p>
            This script has the key, the purse and the program address filled
            in. It sends the same kind of transaction from your own machine and
            prints what the chain says. Change the amount or the recipient and
            run it again.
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
        <HowItWorks
          approved={
            note && note !== "down" && note.purse
              ? dollars(note.purse.approved)
              : undefined
          }
        />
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
