/**
 * Builds the release files in release/: oath-mcp.tgz, oath-cli.tgz and oath-sdk.tgz.
 *
 *   npm run pack
 *
 * They are shared as files and are not on npm. Anyone can run the first two with
 * `npx -y <url>`, so those carry the code they need inside them, along with its
 * licences. Only the native part of LiteSVM stays a dependency, because there is
 * a different one for each kind of machine.
 */
import { build, type Plugin } from "esbuild";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

process.chdir(join(import.meta.dirname, ".."));
const OUT = "release";
const STAGE = join(OUT, ".stage");

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

/** Everything a tarball says about itself, apart from what it contains. */
function manifest(name: string, extra: object) {
  const own = readJson(`packages/${name}/package.json`);
  const { version, description, license } = own;
  return JSON.stringify(
    {
      name: own.name,
      version,
      description,
      type: "module",
      license,
      repository: "github:kushwahaamar-dev/oath",
      private: true,
      engines: { node: ">=20.18" },
      ...extra,
    },
    null,
    2,
  );
}

function pack(name: string) {
  execFileSync("npm", ["pack", "--silent", "--pack-destination", "../.."], {
    cwd: join(STAGE, name),
  });
  const file = join(OUT, `oath-${name}.tgz`);
  const made = readdirSync(OUT).find((f) =>
    f.startsWith(`oath-protocol-${name}-`),
  )!;
  renameSync(join(OUT, made), file);
  console.log(`${file}  ${Math.round(statSync(file).size / 1024)} kB`);
}

/** The licence of every package the bundle took code from. */
function licences(inputs: string[]): string {
  const folders = new Set(
    inputs.flatMap(
      (path) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(path)?.[0] ?? [],
    ),
  );
  return [...folders]
    .sort()
    .map((folder) => {
      const { name, version, license } = readJson(`${folder}/package.json`);
      const file = readdirSync(folder).find((f) =>
        /^(licen[cs]e|copying)/i.test(f),
      );
      const text = file
        ? readFileSync(join(folder, file), "utf8").trim()
        : `Licence: ${license}`;
      return `${name} ${version}\n\n${text}\n`;
    })
    .join(`\n${"-".repeat(72)}\n\n`);
}

/** The fetch that Node has built in, for libraries that still bring their own. */
const builtInFetch: Plugin = {
  name: "built-in-fetch",
  setup(bundle) {
    const namespace = "built-in";
    bundle.onResolve({ filter: /^node-fetch$/ }, () => ({
      path: "fetch",
      namespace,
    }));
    bundle.onLoad({ filter: /^fetch$/, namespace }, () => ({
      contents:
        "module.exports = { default: fetch, Headers, Request, Response };",
    }));
  },
};

async function program(name: string, files: string[], extra: object = {}) {
  const folder = join(STAGE, name);
  const { metafile } = await build({
    entryPoints: [`packages/${name}/src/bin.ts`],
    outdir: join(folder, "dist"),
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "node",
    target: "node20",
    // Older packages in the bundle still call require().
    banner: {
      js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
    },
    external: ["*.node", "litesvm-*", "bufferutil", "utf-8-validate"],
    // Its other build looks for native code, which has a known overflow bug.
    alias: { "bigint-buffer": "bigint-buffer/dist/browser.js" },
    plugins: [builtInFetch],
    metafile: true,
    logLevel: "warning",
  });
  writeFileSync(
    join(folder, "THIRD-PARTY-LICENCES.txt"),
    licences(Object.keys(metafile.inputs)),
  );
  cpSync(`packages/${name}/README.md`, join(folder, "README.md"));
  cpSync("LICENSE", join(folder, "LICENSE"));
  writeFileSync(
    join(folder, "package.json"),
    manifest(name, {
      bin: readJson(`packages/${name}/package.json`).bin,
      files: ["dist", "THIRD-PARTY-LICENCES.txt", ...files],
      ...extra,
    }),
  );
  pack(name);
}

execFileSync("npx", ["tsc", "-b"], { stdio: "inherit" });
if (existsSync(OUT)) rmSync(OUT, { recursive: true });
mkdirSync(join(STAGE, "sdk"), { recursive: true });

await program("cli", []);

// Practice mode looks for the compiled program next to dist/.
mkdirSync(join(STAGE, "mcp"), { recursive: true });
cpSync("packages/sandbox/program", join(STAGE, "mcp/program"), {
  recursive: true,
});
await program("mcp", ["program"], {
  optionalDependencies: readJson("node_modules/litesvm/package.json")
    .optionalDependencies,
});

// The SDK is for building on, so it ships as compiled, with ordinary dependencies.
cpSync("packages/sdk/dist", join(STAGE, "sdk/dist"), {
  recursive: true,
  filter: (path) => !path.endsWith(".map"),
});
cpSync("packages/sdk/README.md", join(STAGE, "sdk/README.md"));
cpSync("LICENSE", join(STAGE, "sdk/LICENSE"));
const { main, types, exports, dependencies } = readJson(
  "packages/sdk/package.json",
);
writeFileSync(
  join(STAGE, "sdk/package.json"),
  manifest("sdk", { main, types, exports, files: ["dist"], dependencies }),
);
pack("sdk");

rmSync(STAGE, { recursive: true });
