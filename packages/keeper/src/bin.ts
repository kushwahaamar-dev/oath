#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { Connection, Keypair } from "@solana/web3.js";
import { OathClient } from "@oath-protocol/sdk";

import { runKeeperTick } from "./index.js";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const once = args.includes("--once") || dryRun;

const flag = (name: string): string | undefined => {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? args[idx + 1] : undefined;
};

const rpcUrl =
  flag("rpc") ?? process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const keypairPath = flag("keypair") ?? process.env.KEEPER_KEYPAIR_PATH;
const intervalSec = Math.max(5, Number(flag("interval") ?? "30"));

let keeper: Keypair | undefined;
if (!dryRun && keypairPath) {
  const secret = Uint8Array.from(
    JSON.parse(readFileSync(keypairPath, "utf8")) as number[],
  );
  keeper = Keypair.fromSecretKey(secret);
}

const client = new OathClient({
  connection: new Connection(rpcUrl, "confirmed"),
  payer: keeper,
});

async function tick() {
  const report = await runKeeperTick({ client, keeper, dryRun });
  process.stdout.write(
    JSON.stringify({ t: new Date().toISOString(), ...report }) + "\n",
  );
}

await tick();
if (!once) {
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    tick()
      .catch((err: unknown) => {
        process.stderr.write(
          `keeper tick failed: ${err instanceof Error ? err.message : String(err)}\n`,
        );
      })
      .finally(() => {
        running = false;
      });
  }, intervalSec * 1000);
}
