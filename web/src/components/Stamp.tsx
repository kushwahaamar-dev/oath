import styles from "./Stamp.module.css";

/**
 * The red overprint. It is used for one thing only: the program refusing
 * something. Nothing else on the site is red.
 */
export function Stamp({
  children,
  sub,
}: {
  children: React.ReactNode;
  sub?: string;
}) {
  return (
    <div className={styles.stamp}>
      <span className={styles.word}>{children}</span>
      {sub ? <span className={styles.sub}>{sub}</span> : null}
    </div>
  );
}

/** Roughens the ink edge. Rendered once, referenced by the stamp's CSS. */
export function StampFilter() {
  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      focusable="false"
      className="visually-hidden"
    >
      <filter id="stamp-ink" x="-5%" y="-5%" width="110%" height="110%">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.9"
          numOctaves="2"
          seed="4"
          result="n"
        />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" />
        <feComponentTransfer>
          <feFuncA type="discrete" tableValues="0 0.9 1 1" />
        </feComponentTransfer>
      </filter>
    </svg>
  );
}
