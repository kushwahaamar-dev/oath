#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseArgs } from "node:util";

import { chainWallet } from "./chain.js";
import { createOathServer, type Wallet } from "./server.js";

const USAGE = `oath-mcp: lets an AI agent spend from an Oath purse, within its limits.

Real chain: set OATH_ADDRESS and OATH_AGENT_KEY (a keypair file), and optionally
SOLANA_RPC_URL (default: devnet) and OATH_WEBSITES (comma-separated).
Practice:   oath-mcp --practice   (test money, nothing to set up)
`;

async function main() {
  const { values } = parseArgs({
    options: {
      practice: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }
  let wallet: Wallet;
  if (values.practice) {
    if (process.platform === "win32") {
      throw new Error(
        "Practice mode runs on macOS and Linux. On Windows, use a real oath: set OATH_ADDRESS and OATH_AGENT_KEY.",
      );
    }
    const { practiceWallet } = await import("./practice.js");
    wallet = await practiceWallet();
  } else {
    wallet = chainWallet(process.env);
  }
  await createOathServer(wallet).connect(new StdioServerTransport());
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : err}\n`);
  process.exitCode = 1;
});
