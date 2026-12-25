#!/usr/bin/env bash
# Build the program, then refresh the copies the packages use: the interface in
# the SDK and the compiled program in the sandbox.
set -euo pipefail
cd "$(dirname "$0")/.."

# Solana only accepts new programs in the SBPF v3 format (SIMD-0500).
anchor build --no-idl -- --tools-version v1.54 --arch v3
mkdir -p target/idl target/types
anchor idl build -o target/idl/oath.json -t target/types/oath.ts

cp target/deploy/oath.so packages/sandbox/program/oath.so
cp target/idl/oath.json packages/sdk/src/idl/oath.json
cp target/types/oath.ts packages/sdk/src/idl/oath.ts
