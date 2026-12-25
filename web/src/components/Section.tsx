import type { ReactNode } from "react";

import styles from "./Section.module.css";

/** A ruled section: the heading in the margin on a wide screen, above the text on a narrow one. */
export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <div className={styles.content}>{children}</div>
    </section>
  );
}
