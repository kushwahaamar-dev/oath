// Writes the package.json of a release tarball: the workspace package's own
// fields, plus every outside dependency its bundle imports. Our own packages
// are bundled into the code, so they are not listed.
import { readFileSync, writeFileSync } from "node:fs";

const [, , name, outFile, ...sources] = process.argv;
const read = (dir) =>
  JSON.parse(
    readFileSync(
      new URL(`../packages/${dir}/package.json`, import.meta.url),
      "utf8",
    ),
  );

const own = read(name);
const dependencies = {};
for (const dir of [name, ...sources]) {
  for (const [dep, range] of Object.entries(read(dir).dependencies ?? {})) {
    if (!dep.startsWith("@oath-protocol/")) dependencies[dep] = range;
  }
}

const manifest = {
  name: own.name,
  version: own.version,
  description: own.description,
  type: "module",
  license: own.license,
  // These packages are shared as files and are not for the npm registry.
  private: true,
  engines: { node: ">=20" },
  ...(own.bin
    ? { bin: own.bin }
    : { main: "./dist/index.js", types: "./dist/index.d.ts" }),
  ...(own.exports ? { exports: own.exports } : {}),
  // Only the MCP server carries the compiled program, for its practice mode.
  files:
    name === "mcp" ? ["dist", "program", "README.md"] : ["dist", "README.md"],
  dependencies: Object.fromEntries(Object.entries(dependencies).sort()),
};
writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`);
