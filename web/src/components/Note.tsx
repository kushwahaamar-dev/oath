import type { ReactNode } from "react";

import { holesMask } from "@/lib/rosette";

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

export interface NoteProps {
  address: string;
  status: string;
  amount: string;
  caption: ReactNode;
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
  children,
}: NoteProps) {
  const punched = PUNCHED[status];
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
      <div className={styles.face}>
        <Rosette address={address} className={styles.rosette} />
        <div className={styles.text}>
          <p
            className={styles.amount}
            style={{ ["--len" as string]: amount.length }}
          >
            {amount}
          </p>
          <p className={styles.caption}>{caption}</p>
          {children}
        </div>
      </div>
      <p className={styles.serial} aria-label={`Oath address ${address}`}>
        <span aria-hidden="true">{address}</span>
      </p>
    </article>
  );
}
