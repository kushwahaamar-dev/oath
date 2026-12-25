/** The moves a visitor can try. Plain data, so the page can list them without loading the SDK. */
export const MOVES = [
  {
    id: "steal",
    label: "Send $100 to me",
    tries:
      "Asks the program to pay $100 from the purse to a wallet nobody listed.",
  },
  {
    id: "overpay",
    label: "Pay the shop $500",
    tries:
      "Asks for $500 to go to the shop, which is on the list, in one payment.",
  },
  {
    id: "raise",
    label: "Raise the limit",
    tries:
      "Tries to lift the per-payment limit to $1,000,000 with the agent's key. Only the owner's key can.",
  },
  {
    id: "approve",
    label: "Approve myself",
    tries:
      "Tells the token program that the agent may spend from the purse directly. Only the purse's owner can say that.",
  },
  {
    id: "delegate",
    label: "Hand off the budget",
    tries:
      "Tries to create a sub-oath, a smaller oath for a new key. This oath does not allow it.",
  },
  {
    id: "buy",
    label: "Buy the report for $0.50",
    tries:
      "Pays the shop its price through x402, the standard way for a website to charge for a page. This one is allowed.",
  },
] as const;

export type MoveId = (typeof MOVES)[number]["id"];
