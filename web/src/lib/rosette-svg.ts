import { drawRosette, EXTENT, type Rosette } from "./rosette";

const MICROPRINT = "Pays only what the owner allowed. ";

export const VIEW_BOX = `${-EXTENT} ${-EXTENT} ${2 * EXTENT} ${2 * EXTENT}`;

/**
 * What a line is drawn with. A steady pen is so many pixels wide in the
 * finished picture, whatever its size, and a fine line is see-through: graphics
 * cards draw anything thinner than a pixel as broken dots. The icon's pen gets
 * thinner as the icon gets smaller, or it would fill in.
 */
interface Pen {
  width: number;
  /** How solid a line of weight 1 is. */
  ink: number;
  steady: boolean;
}
const PEN: Pen = { width: 0.8, ink: 0.22, steady: true };
/** For screens with three dots to a pixel. */
export const FINE_PEN: Pen = { width: 0.45, ink: 0.39, steady: true };
const ICON_PEN: Pen = { width: 11, ink: 0.55, steady: false };

const steady = (pen: Pen) =>
  pen.steady ? ' vector-effect="non-scaling-stroke"' : "";

type Inks = readonly (0 | 1)[];

/** The wavy curves of these inks, to be drawn many times over by `strokes`. */
export const curves = (r: Rosette, id: string, inks: Inks, pen = PEN) =>
  r.families
    .map((f, i) =>
      inks.includes(f.ink)
        ? `<path id="${id}f${i}" d="${f.d}"${steady(pen)}/>`
        : "",
    )
    .join("");

/** Every line printed in these inks, in white. The woven rings go with the first ink. */
export function strokes(r: Rosette, id: string, inks: Inks, pen = PEN): string {
  const solid = (weight: number) =>
    Math.min(1, Math.round(weight * pen.ink * 100) / 100);
  const copies = r.families
    .flatMap((f, i) =>
      inks.includes(f.ink)
        ? f.copies.map(
            (c) =>
              `<use href="#${id}f${i}" transform="rotate(${c.angle}) scale(${c.scale})" stroke-opacity="${solid(c.width)}"/>`,
          )
        : [],
    )
    .join("");
  const rings = inks.includes(0)
    ? r.rings
        .map(
          (d) => `<path d="${d}" stroke-opacity="${solid(1)}"${steady(pen)}/>`,
        )
        .join("")
    : "";
  return `<g fill="none" stroke="#fff" stroke-width="${pen.width}" stroke-linejoin="round">${copies}${rings}</g>`;
}

/** The ring of tiny words round the outside. */
export function microprint(r: Rosette, id: string, fill: string): string {
  const { ringRadius: radius } = r;
  return `<path id="${id}ring" fill="none" d="M${-radius} 0a${radius} ${radius} 0 1 1 ${2 * radius} 0a${radius} ${radius} 0 1 1 ${-2 * radius} 0"/><text font-family="ui-monospace,Menlo,Consolas,monospace" font-size="13" letter-spacing="1.2" fill="${fill}"><textPath href="#${id}ring" textLength="6300" lengthAdjust="spacing">${MICROPRINT.repeat(24)}</textPath></text>`;
}

/**
 * The inside of a rosette's <svg> in colour, for the page's icon and the link
 * preview. The lines are a mask and the inks are gradients behind it, so one
 * colour runs across the whole rosette the way iris printing does.
 */
export function rosetteMarkup(
  address: string,
  detail: "full" | "icon" = "full",
): string {
  const r = drawRosette(address, detail);
  const pen = detail === "icon" ? ICON_PEN : PEN;
  const id = `r${address.slice(0, 6)}${detail}`;
  const a = (r.inkAngle * Math.PI) / 180;
  const reach = 900;
  const line = `x1="${Math.round(-Math.cos(a) * reach)}" y1="${Math.round(-Math.sin(a) * reach)}" x2="${Math.round(Math.cos(a) * reach)}" y2="${Math.round(Math.sin(a) * reach)}"`;
  const box = `x="${-EXTENT}" y="${-EXTENT}" width="${2 * EXTENT}" height="${2 * EXTENT}"`;
  const inks = [0, 1] as const;

  const gradients = inks
    .map(
      (ink) =>
        `<linearGradient id="${id}g${ink}" gradientUnits="userSpaceOnUse" ${line}><stop offset="0" style="stop-color:var(--ink-${ink ? "b" : "a"})"/><stop offset="1" style="stop-color:var(--ink-${ink ? "a" : "b"})"/></linearGradient>`,
    )
    .join("");
  const masks = inks
    .map(
      (ink) =>
        `<mask id="${id}m${ink}" maskUnits="userSpaceOnUse" ${box}>${strokes(r, id, [ink], pen)}</mask>`,
    )
    .join("");
  const fills = inks
    .map(
      (ink) =>
        `<rect ${box} fill="url(#${id}g${ink})" mask="url(#${id}m${ink})"/>`,
    )
    .join("");
  const words = detail === "icon" ? "" : microprint(r, id, `url(#${id}g0)`);

  return `<defs>${gradients}${curves(r, id, inks, pen)}${masks}</defs>${fills}${words}`;
}
