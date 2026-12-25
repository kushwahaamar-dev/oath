import { OATH_IDL } from "@oath-protocol/sdk";
import type { Metadata } from "next";
import Link from "next/link";

import { CodeBlock } from "@/components/CodeBlock";
import { HowItWorks } from "@/components/HowItWorks";
import { NotStops } from "@/components/NotStops";
import { OATH_ANSWERS } from "@/lib/answers";
import type { OathErrorCode } from "@oath-protocol/sdk";
import { challenge } from "@/lib/challenge";
import { MCP_COMMAND, RPC_URL, SDK_INSTALL } from "@/lib/config";
import { snippet } from "@/lib/snippets";

import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "Docs",
  description:
    "Use Oath from an agent, from code, or in a shop. Every error the program can return and what to do about it.",
};

export const dynamic = "force-dynamic";

const SECTIONS = [
  ["try-it", "Try it in a minute"],
  ["devnet", "Use it on devnet"],
  ["sdk", "From code"],
  ["shops", "For shops"],
  ["not-stopped", "What it does not stop"],
  ["how", "How it works"],
  ["errors", "Every error"],
] as const;

export default function Docs() {
  const programId = OATH_IDL.address;

  return (
    <div className={styles.layout}>
      <nav aria-label="On this page" className={styles.side}>
        <ul>
          {SECTIONS.map(([id, title]) => (
            <li key={id}>
              <a href={`#${id}`}>{title}</a>
            </li>
          ))}
        </ul>
      </nav>

      <article className={styles.body}>
        <h1>Docs</h1>

        <section id="try-it" aria-labelledby="h-try-it">
          <h2 id="h-try-it">Try it in a minute</h2>
          <p>
            The fastest way to see the limits work is the home page: it
            publishes an agent&apos;s key and invites you to steal the money. To
            put the same limits on your own agent, with practice money on your
            own machine, run this once:
          </p>
          <CodeBlock
            code={MCP_COMMAND}
            label="Command that adds Oath to Claude Code"
            language="shell"
          />
          <p>
            In practice mode the agent plays with practice money on your
            machine, under the same kind of limits.
          </p>
          {challenge ? (
            <p>
              To attack the live oath from your own machine, the home page has a
              script with the key, the purse and the program address already
              filled in. <Link href="/#your-way">Go to the script</Link>.
            </p>
          ) : null}
        </section>

        <section id="devnet" aria-labelledby="h-devnet">
          <h2 id="h-devnet">Use it on devnet</h2>
          <p>
            The program&apos;s address is <code>{programId}</code>. This site
            reads {new URL(RPC_URL).host}. You need devnet SOL for the owner (to
            create accounts) and a token to hold in the purse. Oath works with
            any SPL token, and the challenge uses test dollars with six
            decimals, like USDC.
          </p>
          <p>
            An oath names one agent, the wallets it may pay, a limit for each
            payment, a limit in total and an end date. The agent posts a small
            deposit when the oath is created, so both of you sign that one
            transaction.
          </p>
        </section>

        <section id="sdk" aria-labelledby="h-sdk">
          <h2 id="h-sdk">From code</h2>
          <p>
            The TypeScript SDK is the package <code>@oath-protocol/sdk</code>,
            in <code>packages/sdk</code> of the repository. It is not on the npm
            registry. Install it from the release file, or build it from a clone
            of the repository. It builds every instruction of the program and
            works out every address for you. The snippets below are files in
            this site&apos;s repository, and its tests run them against the real
            program. They use top-level <code>await</code>, so save them as{" "}
            <code>.mts</code> files.
          </p>
          <CodeBlock
            code={SDK_INSTALL}
            label="Command that installs the SDK"
            language="shell"
          />
          <h3>The owner opens an oath and funds the purse</h3>
          <CodeBlock
            code={snippet("open-oath.ts")}
            label="Open an oath"
            language="typescript"
          />
          <h3>The agent pays</h3>
          <CodeBlock
            code={snippet("agent-pay.ts")}
            label="Pay from the purse"
            language="typescript"
          />
          <p>
            The program checks the oath, then moves the money as the
            purse&apos;s delegate. A refused payment does not change anything
            except the fee.
          </p>
          <h3>The agent pays for web pages</h3>
          <CodeBlock
            code={snippet("agent-fetch.ts")}
            label="A fetch that pays"
            language="typescript"
          />
          <h3>The owner ends it and takes the money back</h3>
          <CodeBlock
            code={snippet("end-oath.ts")}
            label="End an oath"
            language="typescript"
          />
        </section>

        <section id="shops" aria-labelledby="h-shops">
          <h2 id="h-shops">For shops</h2>
          <p>
            An Oath payment is a standard x402 &quot;exact&quot; payment on
            Solana, made through a program so that the agent&apos;s wallet can
            be empty. If your shop uses the official x402 library, add one
            argument to the scheme it checks payments with:
          </p>
          <CodeBlock
            code={snippet("shop.ts")}
            label="Accept Oath payments in an x402 shop"
            language="typescript"
          />
          <p>
            Your shop is paid when and only when it serves. Try it on this site:{" "}
            <code>GET /api/shop/space-weather</code> costs $0.50 and returns
            live numbers from NOAA. Without a payment it answers 402 and says
            what it wants.
          </p>
        </section>

        <section id="not-stopped" aria-labelledby="h-not-stopped">
          <h2 id="h-not-stopped">What it does not stop</h2>
          <NotStops />
        </section>

        <section id="how" aria-labelledby="h-how">
          <h2 id="h-how">How it works</h2>
          <HowItWorks />
          <p>
            The oath is checked on every payment: recipient list, per-payment
            limit, total, end date, action type and, if the oath has one, the
            website list. A sub-oath is narrower than its parent in every way
            and stops as soon as anything above it ends. The deposit goes only
            to the agent when the oath ends, or to the owner by a ruling the
            judge signed for exactly that oath, amount and evidence.
          </p>
        </section>

        <section id="errors" aria-labelledby="h-errors">
          <h2 id="h-errors">Every error</h2>
          <p>
            This list is generated from the program&apos;s interface, and the
            build stops if the program gains an error that has no entry here.
          </p>
          <dl className={styles.errors}>
            {OATH_IDL.errors.map((e) => {
              const answer = OATH_ANSWERS[e.name as OathErrorCode];
              return (
                <div key={e.name} id={`error-${e.name}`}>
                  <dt>
                    <code>{e.name}</code> <span>{e.code}</span>
                  </dt>
                  <dd>
                    <p>{answer.said}</p>
                    <p className={styles.fix}>{answer.fix}</p>
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      </article>
    </div>
  );
}
