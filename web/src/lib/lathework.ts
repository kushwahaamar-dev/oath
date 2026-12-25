import { sha256 } from "@noble/hashes/sha2";

export const LATHE_WIDTH = 1200;
export const LATHE_HEIGHT = 400;

/**
 * The fine wave tint under the figures of a banknote: parallel lines that
 * swell and thin where two slow waves meet. Seeded by the address, so each
 * oath has its own.
 */
export function latheLines(address: string, count = 44): string[] {
  const bytes = sha256(new TextEncoder().encode(`${address}:lathe`));
  const first = 2 + (bytes[0]! % 3);
  const second = 3 + (bytes[1]! % 4);
  const swing = 14 + (bytes[2]! % 10);
  const step = 16;
  return Array.from({ length: count }, (_, i) => {
    const base = ((i + 0.5) * LATHE_HEIGHT) / count;
    const phase = (i / count) * Math.PI * 2;
    let d = "";
    for (let x = 0; x <= LATHE_WIDTH; x += step) {
      const t = (x / LATHE_WIDTH) * Math.PI * 2;
      const y =
        base +
        swing * Math.sin(first * t + phase * 2) * Math.cos(second * t - phase);
      d += `${x === 0 ? "M" : "L"}${x} ${Math.round(y * 10) / 10}`;
    }
    return d;
  });
}
