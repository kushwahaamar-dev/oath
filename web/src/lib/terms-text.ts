import type { OathAccountView, PurseView } from "@oath-protocol/sdk";

import type { EffectiveStatus } from "./chain";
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

const who = (oath: OathAccountView, names: Record<string, string>) =>
  oath.allowedRecipients
    .map((r) => {
      const address = r.toBase58();
      return names[address]
        ? `${names[address]} (${shortAddress(address)})`
        : shortAddress(address);
    })
    .join(", ");

/**
 * What the agent can still spend: nothing once the oath or one above it has
 * ended or there is no purse, otherwise the least of what the owner approved,
 * what the purse holds and what the oath's own total leaves.
 */
export function spendable(
  oath: OathAccountView,
  purse: PurseView | null,
  status: EffectiveStatus,
) {
  if (status !== "Active" || !purse) return 0n;
  const left = oath.spendCap - oath.spent;
  const least = purse.approved < purse.balance ? purse.approved : purse.balance;
  return least < left ? least : left;
}

/** The terms of an oath for the ruled table on its note. */
export function termRows(
  oath: OathAccountView,
  names: Record<string, string> = {},
): { label: string; value: string }[] {
  const count = oath.allowedRecipients.length;
  return [
    {
      label: count === 1 ? "Pays one wallet" : `Pays ${count} wallets`,
      value: `${who(oath, names)}, and nobody else`,
    },
    { label: "Each payment", value: `up to ${dollars(oath.perTxCap)}` },
    { label: "Ends", value: longDate(oath.expiry) },
  ];
}

/** How the amount on the note is worked out, in one sentence. */
export function spendableWhy(
  oath: OathAccountView,
  purse: PurseView | null,
): string | null {
  if (!purse) return null;
  return `Worked out as the least of three numbers: ${dollars(purse.approved)} the owner approved, ${dollars(purse.balance)} in the purse, and ${dollars(oath.spendCap - oath.spent)} left of the oath's ${dollars(oath.spendCap)} total.`;
}
