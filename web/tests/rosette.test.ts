import { describe, expect, it } from "vitest";

import { LAYERS, printLayer } from "../src/lib/print";
import { drawRosette, punchedWord, ribbonTile } from "../src/lib/rosette";

const A = "3P7o9Mh8BCfA7ijY9Kie8toJJSdiut4HqpJZwXDPjrKv";
const B = "GUiFbpr7idjPwnRvGy1yhAh4xvbsSnPDFRzqvzWaTqgq";

describe("the rosette", () => {
  it("is the same drawing for the same address, every time", () => {
    expect(JSON.stringify(drawRosette(A))).toBe(JSON.stringify(drawRosette(A)));
    expect(ribbonTile(A)).toBe(ribbonTile(A));
  });

  it("is a different drawing for a different address", () => {
    expect(JSON.stringify(drawRosette(A))).not.toBe(
      JSON.stringify(drawRosette(B)),
    );
    expect(ribbonTile(A)).not.toBe(ribbonTile(B));
  });

  it("has engraving density: hundreds of strokes, with varied weight", () => {
    const r = drawRosette(A);
    const strokes =
      r.families.reduce((n, f) => n + f.copies.length, 0) + r.rings.length;
    expect(strokes).toBeGreaterThan(300);
    const widths = new Set(
      r.families.flatMap((f) => f.copies.map((c) => c.width)),
    );
    expect(widths.size).toBeGreaterThan(20);
  });

  it("draws a much smaller version for the favicon", () => {
    const full = drawRosette(A, "full");
    const icon = drawRosette(A, "icon");
    const count = (r: typeof full) =>
      r.families.reduce((n, f) => n + f.copies.length, 0);
    expect(count(icon)).toBeLessThan(count(full) / 4);
    expect(icon.families[0]!.d.length).toBeLessThan(
      full.families[0]!.d.length / 3,
    );
  });

  it("closes every curve: it ends where it started", () => {
    for (const f of drawRosette(A).families) {
      const [start, steps] = f.d.split("l") as [string, string];
      const [x, y] = start.slice(1).split(" ").map(Number) as [number, number];
      const nums = steps.replace(/-/g, " -").trim().split(/\s+/).map(Number);
      let px = x;
      let py = y;
      for (let i = 0; i < nums.length; i += 2) {
        px += nums[i]!;
        py += nums[i + 1]!;
      }
      expect(Math.abs(px - x) + Math.abs(py - y)).toBeLessThan(2);
    }
  });

  it("punches a word as holes on a grid", () => {
    const { holes, columns } = punchedWord("ended");
    expect(columns).toBe(29);
    expect(holes.length).toBeGreaterThan(40);
    expect(punchedWord("ended")).toEqual(punchedWord("ENDED"));
  });
});

describe("the wave tint", () => {
  it("is drawn from the address alone and differs between oaths", async () => {
    const { latheLines } = await import("../src/lib/lathework");
    expect(latheLines(A)).toEqual(latheLines(A));
    expect(latheLines(A)).not.toEqual(latheLines(B));
    expect(latheLines(A)).toHaveLength(120);
  });
});

describe("the layers of a note's print", () => {
  it("are whole pictures in white, so a style sheet can ink them", () => {
    for (const layer of LAYERS) {
      const svg = printLayer(A, layer);
      expect(svg, layer).toMatch(/^<svg xmlns=.*<\/svg>$/s);
      expect(svg, layer).not.toMatch(/var\(|undefined|NaN/);
      expect(printLayer(B, layer), layer).not.toBe(svg);
    }
  });

  it("draw every line of the rosette once between the two inks", () => {
    const r = drawRosette(A);
    const lines = (layer: "rosette-a" | "rosette-b") =>
      printLayer(A, layer).match(/<use /g)!.length;
    expect(lines("rosette-a") + lines("rosette-b")).toBe(
      r.families.reduce((n, f) => n + f.copies.length, 0),
    );
  });
});
