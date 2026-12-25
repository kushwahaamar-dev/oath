import { sha256 } from "@noble/hashes/sha2";

export const LATHE_WIDTH = 1200;
export const LATHE_HEIGHT = 400;

/**
 * The fine wave tint under the figures of a banknote: parallel lines that
 * swell and thin where two slow waves meet. Seeded by the address, so each
 * oath has its own.
 */
export function latheLines(address: string, count = 120): string[] {
  const bytes = sha256(new TextEncoder().encode(`${address}:lathe`));
  const first = 2 + (bytes[0]! % 3);
  const second = 3 + (bytes[1]! % 4);
  const swing = 12 + (bytes[2]! % 8);
  const pinch = 1 + (bytes[3]! % 3);
  const step = 40;
  return Array.from({ length: count }, (_, i) => {
    const base = ((i + 0.5) * LATHE_HEIGHT) / count;
    const phase = (i / count) * Math.PI * 2;
    const height = (x: number) => {
      const t = (x / LATHE_WIDTH) * Math.PI * 2;
      // A second, slower wave swells and pinches the first, so the lines
      // crowd together in some places and open out in others.
      const swell = 0.55 + 0.45 * Math.sin(pinch * t - phase * 1.5);
      const y =
        base +
        swing *
          swell *
          Math.sin(first * t + phase * 2) *
          Math.cos(second * t - phase);
      return Math.round(y * 10) / 10;
    };
    // Curves from midpoint to midpoint, so the line has no corners.
    let d = `M0 ${height(0)}`;
    for (let x = step; x < LATHE_WIDTH; x += step) {
      const y = height(x);
      const half = Math.round(((y + height(x + step)) / 2) * 10) / 10;
      d += `Q${x} ${y} ${x + step / 2} ${half}`;
    }
    return `${d}L${LATHE_WIDTH} ${height(LATHE_WIDTH)}`;
  });
}

/** A pen stroke for the owner's signature, different for every address. */
export function penMark(address: string): string {
  const bytes = sha256(new TextEncoder().encode(`${address}:pen`));
  let d = `M4 ${24 + (bytes[0]! % 8)}`;
  for (let i = 1; i <= 7; i++) {
    const x = 4 + i * 16;
    const y = 6 + (bytes[i]! % 28);
    const cx = x - 8;
    const cy = 2 + (bytes[i + 8]! % 34);
    d += `Q${cx} ${cy} ${x} ${y}`;
  }
  return `${d}q10 -6 18 2`;
}
