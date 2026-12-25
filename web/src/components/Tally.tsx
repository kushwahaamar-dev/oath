import { describe } from "@/lib/attempt-text";
import { readTally } from "@/lib/chain";
import { explorerTx } from "@/lib/config";
import { ago, dollars } from "@/lib/format";

import styles from "./Tally.module.css";
import { Unreachable } from "./Unreachable";

/** Recent attempts, counted from the chain and nowhere else. */
export async function Tally() {
  const tally = await readTally().catch(() => "down" as const);
  if (tally === "down") return <Unreachable what="the list of attempts" />;
  if (!tally) return null;

  const { attempts, counted, refused, readAt: now } = tally;
  if (counted === 0) {
    return (
      <p className={styles.empty}>
        Nobody has tried yet. The first attempt will show up here within a few
        seconds.
      </p>
    );
  }
  return (
    <div className={styles.tally}>
      <p className={styles.count}>
        <span className={styles.number}>{refused.toLocaleString("en-US")}</span>{" "}
        of the last {counted.toLocaleString("en-US")} transactions involving the
        agent&apos;s key were refused.{" "}
        {(counted - refused).toLocaleString("en-US")} went through. Counted from
        the chain
        {counted === 1000 ? ", which lists at most 1,000 at a time" : ""}.
      </p>
      <ol className={styles.list} aria-label="Most recent attempts">
        {attempts.map((a) => (
          <li key={a.signature} className={styles.row}>
            <span className={styles.when}>
              {a.time ? ago(a.time, now) : "a moment ago"}
            </span>
            <span className={styles.what}>{describe(a, dollars)}</span>
            <span
              className={styles.result}
              data-refused={a.outcome === "refused"}
            >
              {a.outcome === "refused" ? (
                <>
                  Refused: {a.said}
                  <code>{a.error}</code>
                </>
              ) : (
                "Went through"
              )}
            </span>
            <a
              className={styles.link}
              href={explorerTx(a.signature)}
              target="_blank"
              rel="noreferrer"
            >
              Transaction
              <span className="visually-hidden">
                {" "}
                {a.signature.slice(0, 8)}
              </span>
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}
