import { CopyButton } from "./CopyButton";
import styles from "./CodeBlock.module.css";

/** A block of code that can be read without JavaScript and copied with it. */
export function CodeBlock({
  code,
  label,
  language,
}: {
  code: string;
  /** What the code is, for people using a screen reader. */
  label: string;
  language?: string;
}) {
  return (
    <figure className={styles.block}>
      <pre tabIndex={0} aria-label={label} data-language={language}>
        <code>{code}</code>
      </pre>
      <div className={styles.bar}>
        <CopyButton text={code} />
      </div>
    </figure>
  );
}
