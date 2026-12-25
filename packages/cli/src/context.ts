import { OathClient } from "@oath-protocol/sdk";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { str, UsageError, type Parsed } from "./options.js";

/** Everything the commands need from the outside, so tests can supply their own. */
export interface Deps {
  connect(url: string): Connection;
  /** Unix seconds. */
  now(): number;
  out(text: string): void;
  err(text: string): void;
  env: NodeJS.ProcessEnv;
  home: string;
  /** Stops `keep --watch`. */
  signal?: AbortSignal;
}

export const realDeps: Deps = {
  connect: (url) => new Connection(url, "confirmed"),
  now: () => Math.floor(Date.now() / 1000),
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
  env: process.env,
  home: homedir(),
};

const MONIKERS: Record<string, string> = {
  devnet: "https://api.devnet.solana.com",
  mainnet: "https://api.mainnet-beta.solana.com",
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
  localhost: "http://127.0.0.1:8899",
  localnet: "http://127.0.0.1:8899",
};

export const GENESIS = {
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
};

export const USDC_MINT = {
  mainnet: new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
  devnet: new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"),
};

/** What an agent runs to use its oath. */
export const MCP_SERVER =
  "https://github.com/kushwahaamar-dev/oath/releases/latest/download/oath-mcp.tgz";

/** Where `oath new` keeps the keys it makes for agents. */
export const keyFolder = (deps: Deps) => join(deps.home, ".config", "oath");

export function readKeypair(path: string, what: string): Keypair {
  let bytes: unknown;
  try {
    bytes = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    const missing = (err as { code?: string }).code === "ENOENT";
    throw new UsageError(
      missing
        ? `There is no ${what} at ${path}.`
        : `Cannot read the ${what} at ${path}: ${err instanceof Error ? err.message : err}`,
    );
  }
  if (!Array.isArray(bytes) || bytes.length !== 64) {
    throw new UsageError(
      `${path} is not a keypair file: expected a JSON list of 64 numbers, as solana-keygen writes.`,
    );
  }
  try {
    return Keypair.fromSecretKey(Uint8Array.from(bytes as number[]));
  } catch {
    throw new UsageError(
      `${path} has 64 numbers, but they are not a valid keypair.`,
    );
  }
}

/** Write a keypair that only its owner can read. Never replaces a file. */
export function writeKeypair(path: string, keypair: Keypair): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(Array.from(keypair.secretKey)), {
    mode: 0o600,
    flag: "wx",
  });
}

/** An agent's key: the file the person named, or the one `oath new` made. */
export function agentKey(
  { deps }: Session,
  { values }: Parsed,
  agent: PublicKey,
): Keypair {
  const named = str(values["agent-key"]) ?? deps.env.OATH_AGENT_KEY;
  if (named) return readKeypair(named, "agent key file");
  const folder = keyFolder(deps);
  const files = existsSync(folder) ? readdirSync(folder) : [];
  for (const file of files.filter((name) => name.endsWith(".json"))) {
    try {
      const key = readKeypair(join(folder, file), "agent key file");
      if (key.publicKey.equals(agent)) return key;
    } catch {
      // Not a key. Keep looking.
    }
  }
  throw new UsageError(
    `The key of the agent ${agent.toBase58()} is not in ${folder}. Say where it is with --agent-key <file>.`,
  );
}

export interface Session {
  deps: Deps;
  connection: Connection;
  client: OathClient;
  url: string;
  /** The key of the person who owns the money. */
  owner(): Keypair;
  keypairPath: string;
}

export function openSession(values: Parsed["values"], deps: Deps): Session {
  const raw = str(values.url) ?? deps.env.SOLANA_RPC_URL ?? "devnet";
  const url = MONIKERS[raw] ?? raw;
  if (!/^https?:\/\//.test(url)) {
    throw new UsageError(
      `--url "${raw}" is not a web address. Use devnet, mainnet, localhost or an http(s) address.`,
    );
  }
  const connection = deps.connect(url);
  const keypairPath =
    str(values.keypair) ?? join(deps.home, ".config", "solana", "id.json");
  return {
    deps,
    connection,
    client: new OathClient({ connection }),
    url,
    keypairPath,
    owner: () => readKeypair(keypairPath, "keypair file"),
  };
}

export async function clusterOf(
  connection: Connection,
): Promise<"mainnet" | "devnet" | "other"> {
  const hash = await connection.getGenesisHash();
  return hash === GENESIS.mainnet
    ? "mainnet"
    : hash === GENESIS.devnet
      ? "devnet"
      : "other";
}
