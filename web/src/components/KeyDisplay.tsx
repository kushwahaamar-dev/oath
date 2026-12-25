import { CopyButton } from "./CopyButton";
import styles from "./KeyDisplay.module.css";

/**
 * The agent's secret key, large, in rows of an exact length. The text is one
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
      <p id="key-label" className="visually-hidden">
        The agent&apos;s private key, {secret.length} characters
      </p>
      <p className={styles.secret} data-testid="secret-key">
        {secret}
      </p>
      <div className={styles.under}>
        <CopyButton text={secret} label="Copy the key" />
        <p>
          It belongs to the agent at <code>{agent}</code>. You can import it
          into any Solana wallet.
        </p>
      </div>
    </section>
  );
}
