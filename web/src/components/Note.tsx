import type { ReactNode } from "react";

import { holesMask } from "@/lib/rosette";

import { Lathework } from "./Lathework";
import { Ribbon } from "./Ribbon";
import { Rosette } from "./Rosette";
import styles from "./Note.module.css";

/** The word punched through a note that has ended. */
const PUNCHED: Record<string, string> = {
  Revoked: "ended",
  Fulfilled: "done",
  Slashed: "slashed",
  Expired: "expired",
  Void: "void",
};

const MICROPRINT = "PAYS ONLY WHAT THE OWNER ALLOWED ";

export interface NoteProps {
  address: string;
  status: string;
  amount: string;
  caption: ReactNode;
  /** The terms as label and value, set as a ruled table. */
  rows?: { label: string; value: string }[];
  children?: ReactNode;
}

/**
 * A banknote for one oath: rosette, a large amount, and the terms. Ended
 * oaths are cancelled the way bonds are, with holes punched through the paper.
 */
export function Note({
  address,
  status,
  amount,
  caption,
  rows,
  children,
}: NoteProps) {
  const punched = PUNCHED[status];
  const serial = address.slice(0, 8).toUpperCase();
  return (
    <article
      className={styles.note}
      data-status={status}
      style={
        punched ? { ["--holes" as string]: holesMask(punched) } : undefined
      }
    >
      {punched ? <div className={styles.holes} aria-hidden="true" /> : null}
      <Ribbon address={address} side="top" />
      <Ribbon address={address} side="bottom" />
      <Ribbon address={address} side="left" />
      <Ribbon address={address} side="right" />
      <Lathework address={address} />
      {(["tl", "tr", "bl", "br"] as const).map((corner) => (
        <Rosette
          key={corner}
          address={address}
          detail="icon"
          title={false}
          className={`${styles.corner} ${styles[corner]}`}
        />
      ))}
      <p className={`${styles.number} ${styles.numberTop}`} aria-hidden="true">
        No. {serial}
      </p>
      <div className={styles.face}>
        <Rosette address={address} className={styles.rosette} />
        <div className={styles.text}>
          <div className={styles.panel}>
            <p
              className={styles.amount}
              style={{ ["--len" as string]: amount.length }}
            >
              {amount}
            </p>
            <p className={styles.micro} aria-hidden="true">
              {MICROPRINT.repeat(40)}
            </p>
          </div>
          <p className={styles.caption}>{caption}</p>
          {rows ? (
            <dl className={styles.rows}>
              {rows.map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {children}
        </div>
      </div>
      <p className={styles.serial}>
        <span className="visually-hidden">Oath address </span>
        {address}
      </p>
      <p
        className={`${styles.number} ${styles.numberBottom}`}
        aria-hidden="true"
      >
        No. {serial}
      </p>
    </article>
  );
}
