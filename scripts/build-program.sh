#!/usr/bin/env bash
# Build the program, then refresh the copies the packages use: the interface in
# the SDK and the compiled program in the sandbox.
set -euo pipefail
cd "$(dirname "$0")/.."

# Newer platform tools produce a binary that crashes in the in-memory VM.
anchor build --no-idl -- --tools-version v1.52
mkdir -p target/idl target/types
anchor idl build -o target/idl/oath.json -t target/types/oath.ts

cp target/deploy/oath.so packages/sandbox/program/oath.so
cp target/idl/oath.json packages/sdk/src/idl/oath.json
cp target/types/oath.ts packages/sdk/src/idl/oath.ts
