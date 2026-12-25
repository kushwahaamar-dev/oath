import { OathClient } from "@oath-protocol/sdk";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";

import { publicOnly } from "./public-only.js";
import type { Wallet } from "./server.js";

export const DEFAULT_RPC = "https://api.devnet.solana.com";

export function readKeypair(path: string): Keypair {
  let bytes: unknown;
  try {
    bytes = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(
      `Cannot read the agent key file ${path}: ${err instanceof Error ? err.message : err}`,
    );
  }
  if (!Array.isArray(bytes) || bytes.length !== 64) {
    throw new Error(
      `${path} is not a keypair file: expected a JSON list of 64 numbers, as solana-keygen writes.`,
    );
  }
  return Keypair.fromSecretKey(Uint8Array.from(bytes as number[]));
}

/** The wallet described by OATH_ADDRESS, OATH_AGENT_KEY and the optional settings. */
export function chainWallet(vars: NodeJS.ProcessEnv): Wallet {
  const {
    OATH_ADDRESS,
    OATH_AGENT_KEY,
    OATH_WEBSITES,
    OATH_ALLOW_LOCAL_FETCH,
    SOLANA_RPC_URL,
  } = vars;
  if (!OATH_ADDRESS || !OATH_AGENT_KEY) {
    throw new Error(
      "Set OATH_ADDRESS (the oath's address) and OATH_AGENT_KEY (the agent's keypair file), or run with --practice to try it with test money.",
    );
  }
  let oath: PublicKey;
  try {
    oath = new PublicKey(OATH_ADDRESS);
  } catch {
    throw new Error(`OATH_ADDRESS "${OATH_ADDRESS}" is not a Solana address.`);
  }
  return {
    client: new OathClient({
      connection: new Connection(SOLANA_RPC_URL || DEFAULT_RPC, "confirmed"),
    }),
    agent: readKeypair(OATH_AGENT_KEY),
    oath,
    websites: OATH_WEBSITES?.split(",")
      .map((w) => w.trim())
      .filter(Boolean),
    // Off by default, so that a page the agent reads cannot send it to a service on the owner's network.
    fetch: OATH_ALLOW_LOCAL_FETCH === "1" ? fetch : publicOnly(fetch),
  };
}
