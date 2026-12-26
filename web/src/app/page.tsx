import { CodeBlock } from "@/components/CodeBlock";
import { CopyButton } from "@/components/CopyButton";
import { HowItWorks } from "@/components/HowItWorks";
import { KeyDisplay } from "@/components/KeyDisplay";
import { LiveFigures, LiveNote, LiveTally } from "@/components/Live";
import { Moves } from "@/components/Moves";
import { NotStops } from "@/components/NotStops";
import { Section } from "@/components/Section";
import { challenge } from "@/lib/challenge";
import { MCP_COMMAND, RPC_URL, SITE_URL } from "@/lib/config";
import { shortAddress } from "@/lib/format";
import { orLastCopy, readAttempts, readLiveNote } from "@/lib/live";
import { sponsorKeypair } from "@/lib/sponsor-server";
import { stealScript } from "@/lib/snippets";

import styles from "./page.module.css";

// Everyone gets the same copy, made again once an hour. The figures in it are
// where a visitor starts. Their browser then asks for the latest.
export const revalidate = 3600;

export default async function Home() {
  if (!challenge) return <NotSeeded />;
  const feePayer = sponsorKeypair()?.publicKey.toBase58() ?? null;
  const read = Promise.all([readLiveNote(), readAttempts()]);
  const [note, attempts] = (await orLastCopy(read)) ?? [null, null];

  return (
    <LiveFigures first={{ note, attempts }}>
      <div className={styles.page}>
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
          <LiveNote oath={challenge.oath} />
          <KeyDisplay
            secret={challenge.agentSecretKey}
            agent={challenge.agent}
          />
        </section>

        <Section id="moves-title" title="Your moves">
          <p className={styles.intro}>
            Each button builds a real transaction, signs it with the key above
            and sends it to devnet. Refused attempts are sent without a
            preflight check, so they land on the chain and you can read them
            there. The site adds a fee payer&apos;s signature to moves the agent
            signed, so the agent needs no SOL.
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
              in. It sends the same kind of transaction from your own machine
              and prints what the chain says. Save it as <code>steal.mts</code>.
              Change the amount or the recipient and run it again.
            </p>
            <details className={styles.script}>
              <summary>Show the whole script</summary>
              <CodeBlock
                code={stealScript(challenge, SITE_URL)}
                label="Script that tries to pay from the purse"
                language="typescript"
              />
            </details>
            <CopyButton
              text={stealScript(challenge, SITE_URL)}
              label="Copy the script"
            />
          </div>
        </Section>

        <Section id="tally-title" title="What people have tried">
          <a className={styles.skipTally} href="#how-title">
            Skip the list of attempts
          </a>
          <LiveTally />
        </Section>

        <Section id="how-title" title="Who holds what">
          <HowItWorks />
        </Section>

        <Section id="not-title" title="What it does not stop">
          <NotStops agentHoldsSol />
        </Section>

        <Section id="agent-title" title="Put it on your agent">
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
            these payments, and for every error and what to do about it. The
            oath on this page is{" "}
            <a href={`/oath/${challenge.oath}`}>
              <code>{shortAddress(challenge.oath)}</code>
            </a>
            .
          </p>
        </Section>
      </div>
    </LiveFigures>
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
          &lt;keypair.json&gt; --sponsor &lt;keypair.json&gt;
        </code>{" "}
        from the repository root. It creates the test dollars, the agent, the
        oath and the purse, and writes <code>web/src/challenge.json</code>. Then
        rebuild.
      </p>
    </section>
  );
}
