"use client";

import { useEffect, useRef, useState } from "react";

import { describe } from "@/lib/attempt-text";
import type { Attempt } from "@/lib/attempts";
import { explorerAddress, explorerTx } from "@/lib/config";
import { dollars } from "@/lib/format";
import { MOVES, type MoveId } from "@/lib/move-list";
import type { Failure } from "@/lib/run-move";
import type { Outcome, Props } from "@/lib/perform";

import styles from "./Moves.module.css";
import { Stamp } from "./Stamp";

type State =
  | { phase: "busy" }
  | { phase: "done"; outcome: Outcome }
  | { phase: "failed"; failure: Failure };

function failureOf(error: unknown): Failure {
  const failure = (error as { failure?: Failure } | null)?.failure;
  return failure ?? { kind: "unreachable" };
}

export function Moves(props: Props) {
  const [states, setStates] = useState<Partial<Record<MoveId, State>>>({});
  const [ready, setReady] = useState(false);
  const loaded = useRef<Promise<typeof import("@/lib/perform")> | null>(null);

  // The SDK and web3.js are large. Fetch them when a visitor shows interest.
  const load = () => (loaded.current ??= import("@/lib/perform"));

  // Without JavaScript the buttons would do nothing, so they start switched off.
  useEffect(() => setReady(true), []);

  async function run(id: MoveId) {
    if (states[id]?.phase === "busy") return;
    setStates((s) => ({ ...s, [id]: { phase: "busy" } }));
    try {
      const { perform } = await load();
      const outcome = await perform(id, props);
      setStates((s) => ({ ...s, [id]: { phase: "done", outcome } }));
    } catch (error) {
      console.error(error);
      setStates((s) => ({
        ...s,
        [id]: { phase: "failed", failure: failureOf(error) },
      }));
    }
  }

  return (
    <ul className={styles.list} onPointerEnter={load} onFocus={load}>
      {MOVES.map((move) => {
        const state = states[move.id];
        const busy = state?.phase === "busy";
        return (
          <li
            key={move.id}
            className={styles.move}
            data-allowed={move.id === "buy"}
          >
            <div className={styles.ask}>
              <button
                type="button"
                className={styles.button}
                disabled={!ready}
                aria-disabled={busy}
                aria-describedby={`${move.id}-tries`}
                onClick={() => run(move.id)}
              >
                {move.label}
              </button>
              <p id={`${move.id}-tries`} className={styles.tries}>
                {move.tries}
              </p>
            </div>
            <div className={styles.answer} aria-live="polite" aria-busy={busy}>
              {state ? <Answer state={state} /> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Answer({ state }: { state: State }) {
  if (state.phase === "busy") {
    return (
      <p className={styles.busy}>
        <span className={styles.sweep} aria-hidden="true" />
        Signing with the key and sending to devnet. Waiting for the chain.
      </p>
    );
  }
  if (state.phase === "failed") return <Trouble failure={state.failure} />;
  const { outcome } = state;
  if (outcome.kind === "attempt") return <Refusal attempt={outcome.attempt} />;
  if (outcome.kind === "shop-failed") {
    return (
      <p className={styles.said}>
        The shop did not serve the report (it answered {outcome.status}). If
        your $0.50 went through all the same, it is in the list below. Try again
        in a moment.
      </p>
    );
  }
  const { report, signature } = outcome;
  return (
    <div className={styles.report}>
      <p className={styles.paid}>Paid $0.50. The shop served the report.</p>
      <dl className={styles.facts}>
        <div>
          <dt>Solar wind</dt>
          <dd>{report.solarWind.speedKmPerSecond} km/s</dd>
        </div>
        <div>
          <dt>Kp index, 0 to 9</dt>
          <dd>{report.kp.index}</dd>
        </div>
        <div>
          <dt>Magnetic storm</dt>
          <dd>{storm("G", report.scales.geomagneticStorms.scale)}</dd>
        </div>
        <div>
          <dt>Radiation storm</dt>
          <dd>{storm("S", report.scales.solarRadiation.scale)}</dd>
        </div>
        <div>
          <dt>Radio blackout</dt>
          <dd>{storm("R", report.scales.radioBlackouts.scale)}</dd>
        </div>
      </dl>
      <p className={styles.source}>
        From {report.source}, read at {report.retrievedAt.slice(11, 19)} UTC.{" "}
        <a href={explorerTx(signature)} target="_blank" rel="noreferrer">
          See the payment on Solana Explorer
        </a>
      </p>
    </div>
  );
}

/** NOAA writes its storm scales as a letter and 1 to 5, and 0 when there is none. */
const storm = (letter: "G" | "S" | "R", scale: number) =>
  scale === 0 ? "None" : `${letter}${scale}`;

function Refusal({ attempt }: { attempt: Attempt }) {
  if (attempt.outcome === "went through") {
    return (
      <p className={styles.paid}>
        It went through: {describe(attempt, dollars)}.{" "}
        <a
          href={explorerTx(attempt.signature)}
          target="_blank"
          rel="noreferrer"
        >
          See it on Solana Explorer
        </a>
      </p>
    );
  }
  return (
    <div className={styles.refusal}>
      <Stamp sub={attempt.by ? `by ${attempt.by}` : undefined}>Refused</Stamp>
      <div>
        <p className={styles.said}>{attempt.said}</p>
        <p className={styles.code}>
          <code>{attempt.error}</code>{" "}
          <a
            href={explorerTx(attempt.signature)}
            target="_blank"
            rel="noreferrer"
          >
            See the failed transaction on Solana Explorer
          </a>
        </p>
      </div>
    </div>
  );
}

function Trouble({ failure }: { failure: Failure }) {
  switch (failure.kind) {
    case "fee-payer-empty":
      return (
        <div className={styles.trouble}>
          <p className={styles.said}>
            The site&apos;s fee payer has run out of devnet SOL, so it cannot
            pay the network fee for your attempt.
          </p>
          <p>
            Nothing was sent. You can try again later, or send a few devnet SOL
            to the fee payer
            {failure.feePayer ? (
              <>
                {" "}
                (
                <a
                  href={explorerAddress(failure.feePayer)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <code>{failure.feePayer}</code>
                </a>
                )
              </>
            ) : null}{" "}
            from a devnet faucet. Or use your own fee payer with the script
            below.
          </p>
        </div>
      );
    case "rate-limited":
      return (
        <p className={styles.said}>
          That is a lot of attempts from one place. Try again in{" "}
          {failure.seconds} seconds.
        </p>
      );
    case "sponsor-refused":
      return (
        <p className={styles.said}>
          The fee payer would not sign this: {failure.message}
        </p>
      );
    case "not-sent":
      return (
        <p className={styles.said}>
          Nothing was sent. The oath&apos;s own check said no: {failure.message}
        </p>
      );
    case "not-confirmed":
      return (
        <p className={styles.said}>
          Sent, but devnet did not confirm it in time.{" "}
          <a
            href={explorerTx(failure.signature)}
            target="_blank"
            rel="noreferrer"
          >
            Check it on Solana Explorer
          </a>
          , then try again.
        </p>
      );
    case "unreachable":
      return (
        <p className={styles.said}>
          Devnet is not answering right now, so nothing was sent. Wait a minute
          and try again. If it keeps happening, the script below does the same
          thing from your machine.
        </p>
      );
  }
}
