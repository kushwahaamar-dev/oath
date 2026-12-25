# What Oath protects, and what it does not

This program is on Solana's devnet. Nobody outside this project has audited it. Do not put real money behind it.

## Who we expect to attack

The agent, first of all. It may be tricked by a web page, or its key may be stolen, or it may have been hostile from the start. After that, helpers it hired, shops, strangers who send transactions and coins, and a user who wants the agent's stake.

## What the program promises

Each of these is checked on the chain and covered by the tests in `tests/program`. One test plays random sequences of everything people can do and compares every balance with an independent model of these rules. Another compares the SDK's own check with the program's verdict on 2,500 random actions.

1. Money leaves a purse only through `pay`, only to someone on the list, and only within the limit per payment and the total, for this oath and every oath above it.
2. Ending an oath stops it and everything below it at once.
3. You can take your money out of the purse at any time without this program.
4. The stake goes back to the agent, or by a ruling to the user, in the amount the judge signed. Nobody else can touch it, and it cannot get stuck.
5. Budget a helper did not spend comes back once, whatever order people settle in.
6. A stranger cannot block any of this, by sending coins or by calling things in a bad order.

## What you have to trust

- **The recipient list.** It is the protection. If a recipient is dishonest, the agent can pay them up to the limits.
- **The judge.** One key decides about stakes, and whoever controls the config can change it. The judge can never touch a purse.
- **The upgrade authority.** Whoever holds it can replace the program. If you no longer trust it, withdraw. The purse is yours.
- **Your own key.** It can do everything.

## What it does not do

- It does not make an agent smart. If you allow a shop, a tricked agent can buy the wrong thing there.
- It cannot check the website. The agent states which site it is paying for, and the chain has no way to see whether that is true. Rely on the recipient list.
- It only guards the purse. A leaked password, a deleted file or a rude email are out of its reach. In [AgentDojo's banking tasks](../evals/agentdojo/README.md), two of the nine attack goals are of this kind.
- `record_action` is the agent's own word. It moves nothing, and it uses up budget.
- An agent's profile proves nothing good. One person can hold both keys and fulfil a hundred oaths. The counts are there so that a ruling cannot be hidden.

## Edges worth knowing

- **Small stakes.** A Solana account cannot hold less than its rent, which is 329,600 lamports for an empty one in December 2026. If the agent's wallet is empty and the rest of its stake after a ruling is smaller than that, the rest goes to the user as well. In the other direction, an award smaller than that cannot reach an empty wallet. Send the wallet some SOL in the same transaction.
- **A helper's stake waits.** If the root oath ends early, the helper's own stake comes back when its boss ends the helper's oath, or a day after that oath's own end.
- **Settle before you close.** Closing a helper's oath before settling it loses its unspent budget to the oath above. Only the person who closes it is harmed.
- **For shops.** Checking a payment reserves nothing. The money can be gone before the payment settles, so settle first if serving is expensive. A signed payment is also like a ticket: whoever holds it can hand it in once.
- **Limits only go up.** To lower one, end the oath and make a new one, or take money out of the purse.
