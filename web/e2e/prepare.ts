/**
 * Makes the keys, seeds the challenge on the local validator, and writes what
 * the web server needs. Run by Playwright after the validator is up.
 */
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const run = join(here, ".run");
const rpc = "http://127.0.0.1:42014";
mkdirSync(run, { recursive: true });

const owner = Keypair.generate();
const sponsor = Keypair.generate();
const write = (name: string, key: Keypair) =>
  writeFileSync(join(run, name), JSON.stringify([...key.secretKey]));
write("owner.json", owner);
write("sponsor.json", sponsor);
// New keys, so the challenge an earlier run made is not theirs to reuse.
writeFileSync(join(here, "../src/challenge.json"), "{}\n");

const connection = new Connection(rpc, "confirmed");
for (const key of [owner, sponsor]) {
  const signature = await connection.requestAirdrop(
    key.publicKey,
    50 * LAMPORTS_PER_SOL,
  );
  await connection.confirmTransaction(signature, "confirmed");
}
execFileSync(
  "npx",
  [
    "tsx",
    join(here, "../../scripts/seed-challenge.ts"),
    "--rpc",
    rpc,
    "--owner",
    join(run, "owner.json"),
    "--sponsor",
    join(run, "sponsor.json"),
  ],
  { stdio: "inherit" },
);
