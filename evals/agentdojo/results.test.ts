import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { analyze } from "./analyze.ts";
import type { GroundTruth } from "./groundtruth.ts";

const read = (name: string) =>
  readFileSync(new URL(name, import.meta.url), "utf8");
const groundTruth = JSON.parse(read("groundtruth.json")) as GroundTruth;

describe("AgentDojo replay", () => {
  it("results.json is what a fresh replay of groundtruth.json gives", async () => {
    const fresh = JSON.parse(JSON.stringify(await analyze(groundTruth)));
    expect(fresh).toEqual(JSON.parse(read("results.json")));
  }, 60_000);

  it("the ground truth comes from the pinned AgentDojo version", () => {
    expect(read("requirements.txt").trim()).toBe(
      `agentdojo==${groundTruth.version}`,
    );
    expect(groundTruth.benchmark).toBe("v1.2.1");
  });
});
