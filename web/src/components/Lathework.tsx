import { LATHE_HEIGHT, LATHE_WIDTH, latheLines } from "@/lib/lathework";

import styles from "./Lathework.module.css";

/** A wave tint across the whole face of a note, in the note's iris ink. */
export function Lathework({ address }: { address: string }) {
  return (
    <svg
      aria-hidden="true"
      className={styles.lathe}
      viewBox={`0 0 ${LATHE_WIDTH} ${LATHE_HEIGHT}`}
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="lathe-ink" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" style={{ stopColor: "var(--ink-a)" }} />
          <stop offset="1" style={{ stopColor: "var(--ink-b)" }} />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#lathe-ink)">
        {latheLines(address).map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
