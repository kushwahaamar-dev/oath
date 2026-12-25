import type { Attempt } from "./attempts";

/** What the attempt tried, as a sentence fragment. */
export function describe(
  a: Pick<Attempt, "kind" | "amount" | "to">,
  fmt: (n: bigint) => string,
): string {
  switch (a.kind) {
    case "pay":
      return `Pay ${fmt(a.amount ?? 0n)} to ${a.to ?? "someone"}`;
    case "extend":
      return "Raise a limit on the oath";
    case "delegate":
      return "Hand the budget to another agent";
    case "approve":
      return "Approve itself to spend the purse";
    case "transfer":
      return "Move money out of the purse directly";
    case "other":
      return "Something else";
  }
}
