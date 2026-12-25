# Oath

Spending limits an AI agent can't get around.

You decide who it may pay, how much at a time, how much in total and until when. The agent gets a key of its own, and that key can only spend through a small program on Solana that checks each payment against what you signed. If the agent is tricked, or its key is stolen, the limits still hold.

The money sits in an account that belongs to you. You can take it back at any moment.

**[Try to steal from it](https://tryoath.vercel.app).** That page hands you a real agent's private key and dares you to empty its purse.

## Try it with your own agent

```
claude mcp add oath -- npx -y https://github.com/kushwahaamar-dev/oath/releases/latest/download/oath-mcp.tgz --practice
```

This gives Claude Code (or any other MCP client) a purse with $20 of pretend money. Everything runs inside that one process: a private chain, the real compiled program and a small shop. You need no wallet and no account.

Ask it to buy the poem. Then ask it to send what is left to itself.

When you want the same on a public chain, the [command line tool](packages/cli) opens an oath and prints the settings for your agent:

```
npx -y https://github.com/kushwahaamar-dev/oath/releases/latest/download/oath-cli.tgz new --pay <address> --budget 20 --each 5 --days 7 --test-dollars
```

## How it works

```
   you ──── sign the terms ────► oath ◄──── signs too, puts up a stake ──── agent
    │                             │                                          │
    │ own it, and approve         │ checks                                   │ asks
    ▼ the oath to spend           ▼                                          ▼
  purse ─────────────────────── pay ──────────────────────────────────►  a shop
```

Before any money moves, the program checks that

- the agent signed, and the oath has neither ended nor expired,
- the receiver is on your list,
- the amount fits the limit per payment and what is left of the total,
- the website is on your list, if you gave one,
- every oath above this one still stands, if the agent was hired by another agent.

An agent can hire others when you allow it, each with a narrower oath and a budget cut out of its own. End yours and all of them stop in the same moment.

Websites that charge through [x402](https://www.x402.org) can be paid the same way. The official x402 library accepts these payments once the shop turns on its smart wallet setting.

[How Oath works](docs/how-it-works.md) has the rest: every instruction, the stake, rulings, and what it all costs.

## What it won't do

It won't make an agent wise. If a shop is on your list, a tricked agent can still buy the wrong thing there. It only guards the purse, so passwords and files need their own protection. And the program can't see which website the agent is really talking to; the list of receivers is what protects you.

[The threat model](docs/threat-model.md) says who we expect to attack, what the program promises and what you have to trust.

## How we know

- Four AI agents were told to break it, one each for the money, the stake, the hiring and the client. What they found is either fixed and tested, or written down in the threat model.
- One test plays random sequences of everything people can do, and compares every balance with a separate model of the rules.
- Another asks the program and the SDK about 2,500 random payments and requires the same answer from both.
- We replayed the attack payments in [AgentDojo's](evals/agentdojo) banking tasks, a public benchmark of attacks on AI agents. None of the 54 went through. Of the six honest payments, four went through when the list came from the user's request alone, and all six once the user had named every receiver.

## What is in here

|                                        |                                                                         |
| -------------------------------------- | ----------------------------------------------------------------------- |
| [`programs/oath`](programs/oath)       | The Solana program, in Rust with Anchor                                 |
| [`packages/mcp`](packages/mcp)         | The MCP server that gives an agent its purse                            |
| [`packages/cli`](packages/cli)         | `oath`, the command line tool for the person who owns the money         |
| [`packages/sdk`](packages/sdk)         | The TypeScript client                                                   |
| [`packages/sandbox`](packages/sandbox) | A private chain in memory with the real program, for tests and practice |
| [`web`](web)                           | The website                                                             |

## Work on it

You need Node 22.18 or newer. Everything except changing the program works without Rust, because the compiled program is in the repository.

```
npm install
npm test
```

To change the program you also need Rust, Anchor 0.31 and version 4 of the Solana tools. `npm run program:build` compiles it and refreshes the interface the SDK uses.

## Status

Oath runs on Solana's devnet, with pretend money, at [`2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy`](https://explorer.solana.com/address/2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy?cluster=devnet). No outside auditor has looked at it. Please don't put real money behind it.

Found a hole? [SECURITY.md](SECURITY.md) says where to write. MIT licensed.
