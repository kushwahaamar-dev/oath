"use client";

import { useState } from "react";

import styles from "./CopyButton.module.css";

/** Copies `text`. Says so in words, for people who cannot see the change. */
export function CopyButton({
  text,
  label = "Copy",
}: {
  text: string;
  label?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2200);
  }

  return (
    <>
      <button type="button" className={styles.copy} onClick={copy}>
        {state === "copied"
          ? "Copied"
          : state === "failed"
            ? "Select it and copy by hand"
            : label}
      </button>
      <span className="visually-hidden" role="status">
        {state === "copied" ? "Copied to the clipboard" : ""}
      </span>
    </>
  );
}
