import { LATHE_HEIGHT, LATHE_WIDTH, latheLines } from "./lathework";
import { drawRosette, ribbonTile } from "./rosette";
import { curves, FINE_PEN, microprint, strokes, VIEW_BOX } from "./rosette-svg";

/**
 * The parts of a note's engraving. Each is served as its own picture, white
 * lines on nothing, and a style sheet inks it by using it as a mask. That
 * keeps the drawings out of the page, and the colours in one place.
 */
export const LAYERS = [
  "rosette-a",
  "rosette-b",
  "rosette-a-fine",
  "rosette-b-fine",
  "counter",
  "tint",
  "edge",
  "edge-upright",
] as const;

export type Layer = (typeof LAYERS)[number];

export const layerUrl = (address: string, layer: Layer) =>
  `url("/oath/${address}/print/${layer}")`;

const sheet = (viewBox: string, inside: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${inside}</svg>`;

export function printLayer(address: string, layer: Layer): string {
  switch (layer) {
    case "rosette-a":
    case "rosette-b":
    case "rosette-a-fine":
    case "rosette-b-fine": {
      const rosette = drawRosette(address);
      const ink = layer.startsWith("rosette-a") ? 0 : 1;
      const pen = layer.endsWith("fine") ? FINE_PEN : undefined;
      const words = ink === 0 ? microprint(rosette, "r", "#fff") : "";
      return sheet(
        VIEW_BOX,
        `<defs>${curves(rosette, "r", [ink])}</defs>${strokes(rosette, "r", [ink], pen)}${words}`,
      );
    }
    case "counter": {
      const rosette = drawRosette(`${address}:counter`, "icon");
      return sheet(
        VIEW_BOX,
        `<defs>${curves(rosette, "c", [0, 1])}</defs>${strokes(rosette, "c", [0, 1])}`,
      );
    }
    case "tint":
      return sheet(
        `0 0 ${LATHE_WIDTH} ${LATHE_HEIGHT}`,
        `<g fill="none" stroke="#fff" stroke-width=".8">${latheLines(address)
          .map((d) => `<path vector-effect="non-scaling-stroke" d="${d}"/>`)
          .join("")}</g>`,
      );
    case "edge":
      return ribbonTile(address);
    case "edge-upright":
      return ribbonTile(address, true);
  }
}
