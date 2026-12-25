# How Oath works

Oath is a Solana program that holds an AI agent to a spending limit. The agent gets its own key. That key can spend from your money only through this program, and only inside limits you both signed.

## The pieces

|               | What it is                                                                                                                         | Address                                        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Oath          | The signed terms: who may be paid, how much per payment and in total, on which websites, until when. Also how much has been spent. | `["oath", user, agent, id]`                    |
| Purse         | An ordinary token account that you own. The oath is approved to spend from it, up to an amount you choose.                         | made by you, from a seed of the oath's address |
| Stake         | SOL the agent puts up. It gets it back unless a judge rules against it.                                                            | `["vault", oath]`                              |
| Config        | One account for the whole deployment: who the judge is, the keeper fee, the smallest stake, and a pause for new oaths.             | `["config"]`                                   |
| Agent profile | Optional. A name for an agent and a count of how its oaths ended.                                                                  | `["agent", agent]`                             |
| Receipt       | Optional. Proof of one declared action that other programs can read.                                                               | `["receipt", oath, number]`                    |

The money never enters Oath. It stays in your own token account, and you can take it out at any time with a normal token transfer, even if this program were gone.

## A payment

The agent calls `pay`. In one instruction the program checks, in this order:

1. The oath's agent signed.
2. The oath is active and has not expired.
3. The owner of the receiving account is on the oath's list.
4. The amount is within the limit per payment, and what has been spent plus this amount is within the total.
5. If the oath limits websites, the one named is in its list (a Merkle proof).
6. Every oath above this one is still active, if it is a sub-oath.
7. The purse belongs to the user who signed the root oath and has approved that oath.

Then it moves the tokens itself. The token program checks the approved amount on top. If anything fails, nothing happens.

A payment uses about 15,000 compute units. With 16 recipients and a list of 1,000 websites it is 23,000, and for a helper three levels down 25,000.

## Instructions

| Instruction                          | Who signs                           | What it does                                                                                                |
| ------------------------------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `create_oath`                        | user and agent                      | Sets the terms and takes the stake. The two keys must differ.                                               |
| `pay`                                | agent                               | Pays someone on the list from the purse.                                                                    |
| `record_action`                      | agent                               | Declares something the chain cannot do, such as an API call. Moves no money, but counts against the budget. |
| `record_action_with_receipt`         | agent                               | The same, and leaves a receipt.                                                                             |
| `extend_oath`                        | user, and the agent to move the end | Raises limits or adds recipients. Root oaths only. Nothing can be lowered; end the oath instead.            |
| `delegate_oath`                      | agent and helper                    | Gives a helper a narrower oath, with its budget taken out of this one.                                      |
| `settle_delegation`                  | anyone                              | Gives a finished helper's unspent budget back to the oath above.                                            |
| `fulfill_oath`                       | user                                | The job is done. The stake goes back.                                                                       |
| `revoke_oath`                        | user                                | Stop now. The stake goes back.                                                                              |
| `slash`                              | anyone, with the judge's signature  | Carries out a ruling on the stake.                                                                          |
| `expire_oath`                        | anyone                              | Returns the stake a day after the oath expired.                                                             |
| `close_oath`                         | user                                | Gets the rent back.                                                                                         |
| `register_agent`                     | agent                               | Sets the agent's public name.                                                                               |
| `initialize_config`, `update_config` | upgrade authority, config authority | Settings of the deployment.                                                                                 |

## Helpers

An agent whose oath allows it can hire another agent. The helper's oath can only be narrower: fewer recipients, smaller limits, an earlier end, websites from the same list. Its whole budget is taken out of the parent's at once, so two helpers and their boss can never spend the same dollar.

Each oath stores the address of the one above it. A helper three levels down has to show all three oaths above it with every payment, and each has to be active. Ending any of them stops everything below it in the same moment.

When a helper's oath ends, anyone can call `settle_delegation` to move the unspent budget up. It can be called again if more comes back from further down, so the order does not matter.

## How an oath ends

An oath is active until one of four things happens, and none of them can be undone: the user fulfils it, the user revokes it, a judge rules on it, or it expires.

After the end date nothing can be paid. The judge can still rule for one more day. Then anyone can return the stake to the agent, and earns the keeper fee for it. The fee is fixed when the oath is signed and is never more than a tenth of the stake.

If the agent's wallet cannot take the stake (an empty Solana account cannot receive less than its rent), it stays with the oath and goes to the user when the oath is closed.

## Rulings

The program cannot see a broken promise that happens off the chain. For that, the config names one judge. A ruling is an Ed25519 signature over these exact bytes:

```
"oath:slash:v2" | config.initialized_at (i64) | oath (32) | amount (u64) | sha256 of the evidence (32)
```

Numbers are little endian. Anyone can submit it, together with Solana's own signature check as the first instruction of the transaction. It is valid until one day after the oath's end. The named amount goes to the user and the rest back to the agent. A deployment without a config has no judge and no rulings.

## Addresses are never used twice

An oath's id has to be the current time in milliseconds, give or take an hour, and an oath can be closed only when its id is out of date. So a closed oath's address can never belong to a new one, and an old ruling, receipt or token approval can never fit it.

## Paying websites

[x402](https://www.x402.org) is a way for a website to ask for payment with the HTTP status 402. Oath pays such sites through the part of the standard made for smart wallets: the shop's checker simulates the transaction, sees the exact transfer inside it and settles it. The agent's wallet can be empty, because the shop's checker pays the network fee.

A shop has to switch that on. With the official library it is one setting, exported as `acceptOathPayments`.

## What it costs

Solana charges a deposit for every account, called rent. In December 2026 an oath's is 0.00275 SOL, and it comes back when the oath is closed. The rent of a receipt (0.00065 SOL) and of an agent's name (0.0012 SOL) does not. You choose the stake. It has to be at least the rent of an empty account, 0.00033 SOL.
