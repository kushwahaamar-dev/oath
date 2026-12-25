import { CopyButton } from "./CopyButton";
import styles from "./KeyDisplay.module.css";

/**
 * The agent's secret key, in rows of an exact length. The text is one
 * unbroken string, so selecting and copying it gives the key and nothing else.
 */
export function KeyDisplay({
  secret,
  agent,
}: {
  secret: string;
  agent: string;
}) {
  return (
    <section className={styles.key} aria-labelledby="key-label">
      <div className={styles.top}>
        <h2 id="key-label" className={styles.label}>
          The agent&apos;s private key, published on purpose
        </h2>
        <CopyButton text={secret} label="Copy the key" />
      </div>
      <p className={styles.secret} data-testid="secret-key">
        {secret}
      </p>
      <p className={styles.under}>
        It belongs to the agent at <code>{agent}</code>. You can import it into
        any Solana wallet.
      </p>
    </section>
  );
}
