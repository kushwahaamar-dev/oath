import { explorerTx } from "@/lib/config";
import { ago } from "@/lib/format";
import type { LiveAttempt } from "@/lib/live";

import styles from "./Tally.module.css";

/** Recent attempts, counted from the chain and nowhere else. `now` is when it was read. */
export function Tally({
  attempts: shown,
  now,
}: {
  attempts: LiveAttempt[];
  now: number;
}) {
  if (shown.length === 0) {
    return (
      <p className={styles.empty}>
        Nobody has tried yet. The first attempt will show up here within a few
        seconds.
      </p>
    );
  }
  const refused = shown.filter((a) => a.refused).length;
  const first = shown.slice(0, 8);
  const rest = shown.slice(8);
  const row = (a: LiveAttempt) => (
    <li key={a.signature} className={styles.row}>
      <span className={styles.when}>
        {a.time ? ago(a.time, now) : "a moment ago"}
      </span>
      <span className={styles.what}>{a.what}</span>
      <span className={styles.result} data-refused={a.refused}>
        {a.refused ? (
          <>
            <strong className={styles.refused}>Refused</strong> {a.said}
            <code>{a.error}</code>
          </>
        ) : (
          <>
            <span className={styles.tick} aria-hidden="true" />
            Went through
          </>
        )}
      </span>
      <a
        className={styles.link}
        href={explorerTx(a.signature)}
        target="_blank"
        rel="noreferrer"
      >
        Transaction
        <span className="visually-hidden"> {a.signature.slice(0, 8)}</span>
      </a>
    </li>
  );
  return (
    <div className={styles.tally}>
      <p className={styles.count}>
        <span className={styles.number}>{refused.toLocaleString("en-US")}</span>
        <span className={styles.sentence}>
          of the last {shown.length.toLocaleString("en-US")} attempts on the
          agent&apos;s money were refused by the program.{" "}
          {(shown.length - refused).toLocaleString("en-US")} went through.
          Counted from the chain. Setting the agent up is not counted.
        </span>
      </p>
      <ol className={styles.list} aria-label="Most recent attempts">
        {first.map(row)}
      </ol>
      {rest.length > 0 ? (
        <details className={styles.more}>
          <summary>Show {rest.length} older attempts</summary>
          <ol className={styles.list} aria-label="Older attempts">
            {rest.map(row)}
          </ol>
        </details>
      ) : null}
    </div>
  );
}
