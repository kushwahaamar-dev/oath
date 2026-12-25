#!/usr/bin/env bash
# Put the program from packages/sandbox/program on devnet, check that the chain
# holds exactly those bytes, then use everything in it once.
#
# keys/deployer.json is the upgrade authority. It needs about 4 SOL, and most of
# that comes back when the upload is finished.
#
#   ./scripts/deploy-devnet.sh [rpc url] [keys folder]
set -euo pipefail
rpc=${1:-https://api.devnet.solana.com}
keys=$(cd "${2:-$(dirname "$0")/../keys}" && pwd)
cd "$(dirname "$0")/.."
program=2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy
binary=packages/sandbox/program/oath.so

solana program deploy "$binary" --program-id "$program" --url "$rpc" \
  --keypair "$keys/deployer.json" --upgrade-authority "$keys/deployer.json"

deployed=$(mktemp)
trap 'rm -f "$deployed"' EXIT
solana program dump "$program" "$deployed" --url "$rpc" >/dev/null
# The account can be longer than the program. The rest is zeros.
size=$(wc -c <"$binary")
cmp <(head -c "$size" "$deployed") "$binary"
if tail -c "+$((size + 1))" "$deployed" | tr -d '\0' | grep -q .; then
  echo "The chain holds more than this program" >&2
  exit 1
fi
echo "The chain runs $(shasum -a 256 "$binary" | cut -c1-64)"

node scripts/prove.ts --rpc "$rpc" --keys "$keys" --out docs/devnet.md
