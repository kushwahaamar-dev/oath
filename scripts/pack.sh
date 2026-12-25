#!/usr/bin/env bash
# Build the release files in release/: oath-mcp.tgz, oath-cli.tgz, oath-sdk.tgz.
#
# They are for sharing as files, not for the npm registry. Anyone can run one
# with `npx -y <url>.tgz` or install it with `npm install <url>.tgz`.
# Our own packages are bundled into the code. Everything else stays an ordinary
# dependency, and litesvm has to, because it is native.
set -euo pipefail
cd "$(dirname "$0")/.."

npx tsc -b
rm -rf release
stage=release/.stage
mkdir -p "$stage"

bundle() { # package name, then the workspace packages whose dependencies it needs
  local name=$1 dir=$stage/$1
  shift
  mkdir -p "$dir"
  node scripts/pack-manifest.mjs "$name" "$dir/package.json" "$@"
  local externals
  externals=$(node -p "Object.keys(require('./$dir/package.json').dependencies).map(d => '--external:' + d).join(' ')")
  # shellcheck disable=SC2086
  npx esbuild "packages/$name/src/bin.ts" --bundle --splitting --format=esm \
    --platform=node --target=node20 --outdir="$dir/dist" --chunk-names=chunk-[hash] \
    $externals --log-level=warning
  cp "packages/$name/README.md" "$dir/README.md"
}

pack() { # package name, then the file name to give the tarball
  (cd "$stage/$1" && npm pack --silent --pack-destination ../.. >/dev/null)
  mv "release/oath-protocol-$1-"*.tgz "release/$2"
}

bundle cli sdk
pack cli oath-cli.tgz

bundle mcp sdk sandbox
# The practice sandbox looks for the program next to dist/.
mkdir -p "$stage/mcp/program"
cp packages/sandbox/program/oath.so "$stage/mcp/program/oath.so"
pack mcp oath-mcp.tgz

# The SDK has nothing of ours to bundle, so it ships as the compiler wrote it.
mkdir -p "$stage/sdk"
node scripts/pack-manifest.mjs sdk "$stage/sdk/package.json"
cp -R packages/sdk/dist "$stage/sdk/dist"
find "$stage/sdk/dist" -name '*.map' -delete
cp packages/sdk/README.md "$stage/sdk/README.md"
pack sdk oath-sdk.tgz

rm -rf "$stage"
(cd release && shasum -a 256 ./*.tgz && ls -l ./*.tgz)
