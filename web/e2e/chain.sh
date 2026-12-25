#!/bin/sh
# A local validator with the Oath program loaded. Ports 42014 to 42017 and 42200 to 42230.
set -e
here="$(cd "$(dirname "$0")" && pwd)"
ledger="$here/.run/ledger"
rm -rf "$ledger"
mkdir -p "$ledger"
exec solana-test-validator --quiet --reset --ledger "$ledger" --limit-ledger-size 500000000 \
  --rpc-port 42014 --faucet-port 42016 --gossip-port 42017 \
  --dynamic-port-range 42200-42230 \
  --bpf-program 2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy \
  "$here/../../packages/sandbox/program/oath.so"
