import type { OathAccountView } from "@oath-protocol/sdk";

import { dollars, longDate, shortAddress } from "./format";

const ZERO = (b: Uint8Array) => b.every((x) => x === 0);

/** The terms of an oath as plain sentences. `names` labels addresses the page knows. */
export function termSentences(
  oath: OathAccountView,
  names: Record<string, string> = {},
): string[] {
  const who = oath.allowedRecipients.map((r) => {
    const address = r.toBase58();
    return names[address]
      ? `${names[address]} (${shortAddress(address)})`
      : shortAddress(address);
  });
  const types = oath.allowedActionTypes;
  const lines = [
    `It may pay ${who.length === 1 ? "one wallet" : `${who.length} wallets`} and nobody else: ${who.join(", ")}.`,
    `No single payment above ${dollars(oath.perTxCap)}.`,
    `No more than ${dollars(oath.spendCap)} in total. ${dollars(oath.spent)} has been spent so far.`,
    `It ends on ${longDate(oath.expiry)}.`,
    types.length === 1 && types[0] === "Payment"
      ? "The agent may make payments. It may not hire sub-agents."
      : `Allowed actions: ${types.join(", ")}.`,
    ZERO(oath.allowedDomainsHash)
      ? "Any website name may be stated with a payment."
      : "Only websites on the oath's list may be stated with a payment.",
  ];
  if (types.includes("Delegate"))
    lines[4] = `Allowed actions: ${types.join(", ")}. It may hire sub-agents with narrower oaths.`;
  return lines;
}
