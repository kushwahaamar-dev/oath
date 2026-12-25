import raw from "../challenge.json";

import type { Challenge } from "./challenge-type";

/** The seeded challenge, or null until `scripts/seed-challenge.ts` has run. */
export const challenge: Challenge | null =
  "oath" in raw ? (raw as unknown as Challenge) : null;
