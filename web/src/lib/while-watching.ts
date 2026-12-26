import { useEffect, useRef } from "react";

const IDLE_MS = 5 * 60_000;
const SIGNS = ["pointermove", "pointerdown", "keydown", "scroll"] as const;

/**
 * Repeats a job every few seconds while somebody is looking: the tab is in
 * front, and they moved, typed or scrolled in the last five minutes. A tab left
 * open overnight asks for nothing, and catches up as soon as they are back.
 */
export function useWhileWatching(
  job: () => void,
  seconds: number,
  { atOnce = false } = {},
) {
  const latest = useRef(job);
  useEffect(() => {
    latest.current = job;
  });

  useEffect(() => {
    let seen = Date.now();
    let ran = atOnce ? 0 : seen;
    const tick = () => {
      const now = Date.now();
      const watching =
        document.visibilityState === "visible" && now - seen < IDLE_MS;
      if (!watching || now - ran < seconds * 1000) return;
      ran = now;
      latest.current();
    };
    const sign = () => {
      seen = Date.now();
    };
    tick();
    const timer = setInterval(tick, 1000);
    for (const name of SIGNS)
      window.addEventListener(name, sign, { passive: true });
    document.addEventListener("visibilitychange", sign);
    return () => {
      clearInterval(timer);
      for (const name of SIGNS) window.removeEventListener(name, sign);
      document.removeEventListener("visibilitychange", sign);
    };
  }, [seconds, atOnce]);
}
