"use client";

import { useEffect, useState } from "react";

import styles from "./ThemeToggle.module.css";

const KEY = "oath-theme";

/** The UV switch. With no choice made, the page follows the system setting. */
export function ThemeToggle() {
  const [uv, setUv] = useState(false);

  useEffect(() => {
    const stored = document.documentElement.dataset.theme;
    setUv(
      stored
        ? stored === "dark"
        : window.matchMedia("(prefers-color-scheme: dark)").matches,
    );
  }, []);

  function flip() {
    const next = !uv;
    setUv(next);
    const theme = next ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      // Private mode: the choice lasts until the page closes.
    }
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={uv}
      onClick={flip}
      className={styles.toggle}
    >
      <span className={styles.track} aria-hidden="true">
        <span className={styles.knob} />
      </span>
      UV light
    </button>
  );
}

/** Runs before first paint so a saved choice does not flash the other theme. */
export const themeScript = `try{var t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;
