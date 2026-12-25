import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Challenge } from "./challenge-type";
import { RPC_URL } from "./config";

/** A file from web/snippets, exactly as it is type-checked and run. */
export function snippet(name: string): string {
  return readFileSync(join(process.cwd(), "snippets", name), "utf8");
}

/** The attack script with this page's real values in place of the placeholders. */
export function stealScript(c: Challenge, site: string): string {
  const values: Record<string, string> = {
    AGENT_SECRET_KEY: c.agentSecretKey,
    PROGRAM_ID: c.programId,
    OATH_ADDRESS: c.oath,
    PURSE_ADDRESS: c.purse,
    MINT_ADDRESS: c.mint,
    RECIPIENT_ADDRESS: c.thief,
    RPC_URL,
    SITE_URL: site,
  };
  return snippet("steal.ts").replace(
    /"([A-Z_]+)"/g,
    (match, name: string) =>
      name in values ? JSON.stringify(values[name]) : match,
  );
}
