import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { analyze } from "./analyze.ts";
import type { GroundTruth } from "./groundtruth.ts";

const dir = (name: string) => fileURLToPath(new URL(name, import.meta.url));

const gt = JSON.parse(
  readFileSync(dir("groundtruth.json"), "utf8"),
) as GroundTruth;
writeFileSync(
  dir("results.json"),
  JSON.stringify(await analyze(gt), null, 2) + "\n",
);
