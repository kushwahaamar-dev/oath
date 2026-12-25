import type { ReactNode } from "react";

import { holesMask } from "@/lib/rosette";
import { penMark } from "@/lib/lathework";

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
};

const MICROPRINT = "PAYS ONLY WHAT THE OWNER ALLOWED";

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
  const isVoid = status === "Void";
  const serial = address.slice(0, 8).toUpperCase();
  const second = address.slice(-6).toUpperCase();
  return (
    <article
      className={styles.note}
      data-status={status}
      style={
        punched ? { ["--holes" as string]: holesMask(punched) } : undefined
      }
    >
      {punched ? <div className={styles.holes} aria-hidden="true" /> : null}
      {isVoid ? (
        <div className={styles.void} aria-hidden="true">
          {Array.from({ length: 5 }, (_, row) => (
            <span key={row}>{"VOID ".repeat(8)}</span>
          ))}
        </div>
      ) : null}
      <Ribbon address={address} side="top" />
      <Ribbon address={address} side="bottom" />
      <Ribbon address={address} side="left" />
      <Ribbon address={address} side="right" />
      <Lathework address={address} />
      {(["tl", "tr", "bl", "br"] as const).map((corner) => (
        <span
          key={corner}
          aria-hidden="true"
          className={`${styles.corner} ${styles[corner]}`}
        >
          {amount}
        </span>
      ))}
      <div className={styles.head} aria-hidden="true">
        <span className={styles.issuer}>OATH</span>
        <span className={styles.title}>{MICROPRINT}</span>
        <span className={styles.number}>No. {serial}</span>
      </div>
      <div className={styles.face}>
        {isVoid ? null : (
          <div className={styles.rosettes}>
            <Rosette address={address} className={styles.rosette} />
            <Rosette
              address={`${address}:counter`}
              detail="icon"
              title={false}
              className={styles.counter}
            />
          </div>
        )}
        <div className={styles.text}>
          <div className={styles.panel}>
            <p
              className={styles.amount}
              style={{ ["--len" as string]: amount.length }}
            >
              {amount}
            </p>
            <p className={styles.micro} aria-hidden="true">
              {Array.from({ length: 12 }, (_, i) => (
                <span key={i}>{MICROPRINT}</span>
              ))}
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
      <div className={styles.foot}>
        <p className={styles.serial}>
          <span className="visually-hidden">Oath address </span>
          {address}
        </p>
        <div className={styles.signature} aria-hidden="true">
          <svg viewBox="0 0 132 40">
            <path d={penMark(address)} />
          </svg>
          <span>Owner</span>
        </div>
        <p className={styles.second} aria-hidden="true">
          Series {second}
        </p>
      </div>
    </article>
  );
}
