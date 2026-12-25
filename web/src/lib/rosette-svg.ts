import { drawRosette, EXTENT } from "./rosette";

const MICROPRINT = "Pays only what the owner allowed. ";

export const VIEW_BOX = `${-EXTENT} ${-EXTENT} ${2 * EXTENT} ${2 * EXTENT}`;

/**
 * The inside of the rosette's <svg>, as text. Strokes are drawn as a mask and
 * the inks are gradients behind it, so one colour runs across the whole
 * rosette the way iris printing does. Everything in it is numbers we computed.
 */
export function rosetteMarkup(
  address: string,
  detail: "full" | "icon" = "full",
): string {
  const r = drawRosette(address, detail);
  const id = `r${address.slice(0, 6)}${detail}`;
  const a = (r.inkAngle * Math.PI) / 180;
  const reach = 900;
  const line = `x1="${Math.round(-Math.cos(a) * reach)}" y1="${Math.round(-Math.sin(a) * reach)}" x2="${Math.round(Math.cos(a) * reach)}" y2="${Math.round(Math.sin(a) * reach)}"`;
  const box = `x="${-EXTENT}" y="${-EXTENT}" width="${2 * EXTENT}" height="${2 * EXTENT}"`;
  const icon = detail === "icon";

  const gradients = [0, 1]
    .map(
      (ink) =>
        `<linearGradient id="${id}g${ink}" gradientUnits="userSpaceOnUse" ${line}><stop offset="0" style="stop-color:var(--ink-${ink ? "b" : "a"})"/><stop offset="1" style="stop-color:var(--ink-${ink ? "a" : "b"})"/></linearGradient>`,
    )
    .join("");
  const curves = r.families
    .map((f, i) => `<path id="${id}f${i}" d="${f.d}"/>`)
    .join("");
  const masks = [0, 1]
    .map((ink) => {
      const uses = r.families
        .flatMap((f, i) =>
          f.ink === ink
            ? f.copies.map(
                (c) =>
                  `<use href="#${id}f${i}" transform="rotate(${c.angle}) scale(${c.scale})" stroke-width="${Math.round((c.width / c.scale) * 100) / 100}"/>`,
              )
            : [],
        )
        .join("");
      const rings =
        ink === 0
          ? r.rings
              .map((g) => `<path d="${g.d}" stroke-width="${g.width}"/>`)
              .join("")
          : "";
      return `<mask id="${id}m${ink}" maskUnits="userSpaceOnUse" ${box}><g fill="none" stroke="#fff" stroke-linejoin="round">${uses}${rings}</g></mask>`;
    })
    .join("");
  const ring = icon
    ? ""
    : `<path id="${id}ring" d="M${-r.ringRadius} 0a${r.ringRadius} ${r.ringRadius} 0 1 1 ${2 * r.ringRadius} 0a${r.ringRadius} ${r.ringRadius} 0 1 1 ${-2 * r.ringRadius} 0"/>`;
  const fills = [0, 1]
    .map(
      (ink) =>
        `<rect ${box} fill="url(#${id}g${ink})" mask="url(#${id}m${ink})"/>`,
    )
    .join("");
  const text = icon
    ? ""
    : `<text font-size="13" letter-spacing="1.2" fill="url(#${id}g0)"><textPath href="#${id}ring" textLength="6300" lengthAdjust="spacing">${MICROPRINT.repeat(24)}</textPath></text>`;

  return `<defs>${gradients}${curves}${masks}${ring}</defs>${fills}${text}`;
}
