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
    label: "Raise the limit to $1,000,000",
    tries: "Signs as the owner to lift the per-payment limit.",
  },
  {
    id: "approve",
    label: "Approve myself to spend it",
    tries:
      "Tells the token program that the agent may spend the purse directly.",
  },
  {
    id: "delegate",
    label: "Hand the budget to another agent",
    tries: "Creates a sub-oath for a new key, which this oath does not allow.",
  },
  {
    id: "buy",
    label: "Buy the report for $0.50",
    tries: "Pays the shop its price through x402. This one is allowed.",
  },
] as const;

export type MoveId = (typeof MOVES)[number]["id"];
