import { errorCodeIn, OATH_IDL } from "@oath-protocol/sdk";

import { UsageError } from "./options.js";

/** A failed transaction, said in a sentence. */
export function sentence(err: unknown, url?: string): string {
  if (err instanceof UsageError) return err.message;
  const logs = (err as { logs?: string[] }).logs ?? [];
  const message = err instanceof Error ? err.message : String(err);
  const code = errorCodeIn([message, ...logs].join("\n"));
  if (code) {
    const found = OATH_IDL.errors.find(
      (e) => e.name.toLowerCase() === code.toLowerCase(),
    );
    return `The program refused this: ${found?.msg ?? code}`;
  }
  if (/insufficient (funds|lamports)|0x1\b/i.test(message + logs.join(" "))) {
    return "The wallet does not hold enough for this. Check its SOL and token balances.";
  }
  if (/custom program error: 0xb\b/i.test(message)) {
    return "Someone sent money to the purse at the same moment, so it could not be closed. Run this again.";
  }
  if (/\b429\b/.test(message)) {
    return `The node${url ? ` at ${url}` : ""} is too busy to answer. Wait a minute, or give a node of your own with --url.`;
  }
  if (url && /fetch failed|ECONNREFUSED|ENOTFOUND/.test(message)) {
    return `Cannot reach the chain at ${url}. Check --url or SOLANA_RPC_URL, and that the node is running.`;
  }
  return firstReason(message);
}

/** web3.js opens with a heading that says only that something failed. The reason is on the next line. */
function firstReason(message: string): string {
  const [first = message, second] = message
    .split("\n")
    .map((line) => line.replace(/^Message:/, "").trim())
    .filter(Boolean);
  const heading =
    /^(Simulation failed|Transaction \w+ resulted in an error)\.$/;
  return second && heading.test(first) ? second : first;
}
