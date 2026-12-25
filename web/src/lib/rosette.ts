import { sha256 } from "@noble/hashes/sha2";

/**
 * The rosette on an oath is drawn from its address and nothing else: the same
 * address always gives the same drawing. Each family is one closed wavy curve
 * copied round the centre at small steps, the way lathe-cut guilloche is.
 */

export const EXTENT = 1060;

export interface Family {
  /** One closed curve, as relative integer path data. */
  d: string;
  copies: { angle: number; scale: number; width: number }[];
  /** 0 or 1: which gradient inks it. The two are offset against each other. */
  ink: 0 | 1;
}

export interface Rosette {
  families: Family[];
  /** Woven rings with a wavelength that divides the main curve's lobes. */
  rings: { d: string; width: number }[];
  ringRadius: number;
  /** Where the iris colour starts, in degrees. */
  inkAngle: number;
}

function reader(address: string) {
  const bytes = sha256(new TextEncoder().encode(address));
  let at = 0;
  const next = () => bytes[at++ % bytes.length]!;
  return {
    int: (lo: number, hi: number) => lo + (next() % (hi - lo + 1)),
    unit: () => next() / 255,
  };
}

/** Closed curve r(t) as relative integers, `samples` points round the circle. */
function curve(
  radius: (t: number) => number,
  samples: number,
  phase = 0,
): string {
  let out = "";
  let px = 0;
  let py = 0;
  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * Math.PI * 2;
    const r = radius(t + phase);
    const x = Math.round(r * Math.cos(t));
    const y = Math.round(r * Math.sin(t));
    if (i === 0) out = `M${x} ${y}l`;
    else {
      const dx = x - px;
      const dy = y - py;
      out += `${dx < 0 || out.endsWith("l") ? "" : " "}${dx}${dy < 0 ? "" : " "}${dy}`;
    }
    px = x;
    py = y;
  }
  return out;
}

export function drawRosette(
  address: string,
  detail: "full" | "icon" = "full",
): Rosette {
  const pick = reader(address);
  const icon = detail === "icon";
  const samples = icon ? 160 : 900;
  const thin = (n: number) => (icon ? Math.ceil(n / 6) : n);

  const lobes = pick.int(5, 9);
  const vary = (base: number) => base * (0.8 + pick.unit() * 0.45);
  const bands = [
    {
      radius: 760,
      amp: vary(0.13),
      k: lobes * pick.int(2, 3),
      count: 110,
      scale: [1, 0.9],
      ink: 0,
    },
    {
      radius: 540,
      amp: vary(0.2),
      k: lobes + pick.int(0, 1),
      count: 130,
      scale: [1, 0.8],
      ink: 1,
    },
    {
      radius: 330,
      amp: vary(0.26),
      k: lobes + pick.int(2, 5),
      count: 96,
      scale: [1, 0.78],
      ink: 0,
    },
    {
      radius: 150,
      amp: vary(0.34),
      k: lobes * 2 + pick.int(0, 3),
      count: 60,
      scale: [1, 0.85],
      ink: 1,
    },
  ] as const;
  const wobble = 0.03 + pick.unit() * 0.04;
  const wobbleOrder = lobes * pick.int(4, 6) + pick.int(0, 1);

  return {
    families: bands.map((band, n) => ({
      d: curve(
        (t) =>
          band.radius *
          (1 +
            band.amp * Math.sin(band.k * t) +
            (n % 2 === 0 ? wobble * Math.sin(wobbleOrder * t) : 0)),
        samples,
      ),
      ink: band.ink,
      copies: Array.from({ length: thin(band.count) }, (_, i) => {
        const p = i / thin(band.count);
        const [from, to] = band.scale;
        return {
          angle: round(p * (360 / band.k)),
          scale: round(from + (to - from) * Math.sin(p * Math.PI)),
          width: round(0.55 + 1.5 * Math.abs(Math.sin(p * Math.PI * 2))),
        };
      }),
    })),
    rings: Array.from({ length: icon ? 2 : 6 }, (_, j) => ({
      d: curve(
        (t) => 945 + 26 * Math.sin(lobes * 8 * t + (j * Math.PI * 2) / 6),
        lobes * 8 * (icon ? 12 : 22),
      ),
      width: 1,
    })),
    ringRadius: 1010,
    inkAngle: pick.int(0, 359),
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * A repeating woven ribbon, for the edges of a note. Strokes are white so it
 * can be used as a mask over any ink.
 */
export function ribbonTile(address: string, vertical = false): string {
  const pick = reader(`${address}:ribbon`);
  const waves = pick.int(2, 4);
  const beat = pick.int(1, 2);
  const swing = pick.int(11, 17);
  const count = pick.int(6, 9);
  const w = 240;
  const h = 56;
  const lines = Array.from({ length: count }, (_, j) => {
    const phase = (j / count) * Math.PI * 2;
    let d = "";
    for (let x = 0; x <= w; x += 4) {
      const t = (x / w) * Math.PI * 2 * waves;
      // The beat divides the waves, so the tile ends where it began.
      const y =
        h / 2 + swing * Math.sin(t + phase) * Math.cos((t / waves) * beat);
      d += `${x === 0 ? "M" : "L"}${x} ${round(y)}`;
    }
    return `<path d="${d}" stroke-width="${round(0.7 + 0.7 * Math.abs(Math.sin(phase)))}"/>`;
  });
  const [vw, vh] = vertical ? [h, w] : [w, h];
  const wrap = vertical ? ` transform="matrix(0 1 1 0 0 0)"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="0 0 ${vw} ${vh}"><g fill="none" stroke="#fff"${wrap}>${lines.join("")}</g></svg>`;
}

/** The word punched through an ended oath, as dots on a 5 by 7 grid. */
const LETTERS: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  N: ["10001", "11001", "10101", "10101", "10011", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "01010", "01010", "00100"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
};

/** Hole centres, in grid units, for a word. Width is 6 units a letter. */
export function punchedWord(word: string): {
  holes: { x: number; y: number }[];
  columns: number;
} {
  const holes: { x: number; y: number }[] = [];
  [...word.toUpperCase()].forEach((letter, index) => {
    (LETTERS[letter] ?? []).forEach((row, y) =>
      [...row].forEach((cell, x) => {
        if (cell === "1") holes.push({ x: index * 6 + x, y });
      }),
    );
  });
  return { holes, columns: word.length * 6 - 1 };
}

/**
 * The dots of a word as a mask image, for painting holes over a note. The
 * dots are the only part that is solid.
 */
export function holesMask(word: string): string {
  const { holes, columns } = punchedWord(word);
  const half = columns / 2;
  const circles = holes
    .map(({ x, y }) => {
      const cx = x - half + 0.5;
      const cy = y - 3.5 + 0.5;
      return `M${cx - 0.36} ${cy}a0.36 0.36 0 1 0 0.72 0a0.36 0.36 0 1 0-0.72 0`;
    })
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-half - 1} -5 ${columns + 2} 10" preserveAspectRatio="xMidYMid meet"><path d="${circles}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
