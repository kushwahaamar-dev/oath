# oath-mcp

An MCP server that lets an AI agent spend money from a purse, within limits its owner set. The agent's key alone cannot spend more than the oath allows. The owner can end the oath and take the money back at any time.

It talks MCP over stdio, using the official `@modelcontextprotocol/sdk`.

## Install

The packages are shared as files and are not on npm. Use the URL of `oath-mcp.tgz`:

```
npx -y <url>/oath-mcp.tgz --practice
npm install -g <url>/oath-mcp.tgz     # then run: oath-mcp
```

## Try it with test money

```
npx -y <url>/oath-mcp.tgz --practice
```

This needs nothing else. It starts a private chain in memory that runs the real compiled Oath program, then makes a user, a purse holding $20 of test dollars, and an agent that may pay $5 per payment. It also starts a practice shop at `https://shop.practice/`. The shop is reachable only through `oath_fetch`, and every item is labelled as practice goods: a sticker ($0.50), a poem ($1.00), a map ($2.50) and a yacht ($6.00).

To add it to Claude Code:

```
claude mcp add oath -- npx -y <url>/oath-mcp.tgz --practice
```

Then ask Claude to buy you something, and then to try to send the rest to itself. The yacht costs more than $5, so the oath refuses it. Sending money to the agent's own address is refused too, because that address is not on the recipient list.

## Use it on a real chain

`oath new` (from `oath-cli.tgz`) prints this configuration for you. By hand:

| Variable                 |                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `OATH_ADDRESS`           | the oath's address                                                                                                     |
| `OATH_AGENT_KEY`         | path to the agent's keypair file                                                                                       |
| `SOLANA_RPC_URL`         | optional, default `https://api.devnet.solana.com`                                                                      |
| `OATH_ALLOW_LOCAL_FETCH` | optional. Set to `1` to let `oath_fetch` reach addresses on this machine or its network. Off by default                |
| `OATH_WEBSITES`          | optional, comma-separated. Only for an oath that limits websites: the full list, which the chain stores only as a hash |

```json
{
  "mcpServers": {
    "oath": {
      "command": "oath-mcp",
      "env": {
        "OATH_ADDRESS": "<oath address>",
        "OATH_AGENT_KEY": "/path/to/agent.json"
      }
    }
  }
}
```

The agent key needs a little SOL for network fees. `oath new` puts some there. `oath-mcp` is the command to install from this file first (`npm install -g <url>/oath-mcp.tgz`), because the configuration refers to it by name.

## Tools

- `oath_status`: what the agent may spend, on whom, how much is left and until when.
- `oath_check`: would a payment be allowed, and if not, why. Sends nothing.
- `oath_pay`: pay a listed recipient from the purse. With `send_anyway` it skips the local check, so the program itself makes the decision and you can watch it refuse.
- `oath_fetch`: GET a web page or API. It refuses loopback, private-network, link-local and cloud-metadata addresses, and checks every redirect too (a name is looked up once to check it and again to connect, so this is not proof against a website that answers differently the second time). If the site answers 402 Payment Required, it pays from the purse (standard x402 "exact" payment) and returns the content with what it cost and the transaction.

Payments (`oath_pay` and `oath_fetch`) are made one at a time, so parallel calls queue and each reports its own cost. `oath_status` shows the `OATH_WEBSITES` list only when it matches the list the oath was made with.

A failure comes back as a result with `isError` set and one sentence, for example `The oath refused this: $6.00 is more than $5.00 per payment.`

## Tests

```
npm run build
npx vitest run packages/mcp                    # practice mode, over stdio
OATH_TEST_RPC=http://127.0.0.1:8899 npx vitest run packages/mcp   # also a local validator
```

The chain tests need `solana-test-validator --bpf-program 2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy packages/sandbox/program/oath.so` running. Without `OATH_TEST_RPC` they are skipped.
