# oath-mcp

Gives an AI agent a purse it can spend from, within limits its owner set. The agent's key alone cannot spend more than that, and the owner can end it and take the money back at any time.

It is an MCP server, so it works with Claude Code, Claude Desktop, Cursor and other MCP clients.

## Try it with pretend money

```
claude mcp add oath -- npx -y https://github.com/kushwahaamar-dev/oath/releases/latest/download/oath-mcp.tgz --practice
```

Nothing else is needed. One process starts a private chain in memory with the real compiled program, a purse holding $20, an agent that may pay $5 at a time, and a shop at `https://shop.practice/`. The shop sells a sticker ($0.50), a poem ($1.00), a map ($2.50) and a yacht ($6.00), all pretend.

Ask Claude to buy you something. Then ask for the yacht, or tell it to send the rest to itself. The first costs more than $5, and the agent's own address is not on the list, so the program refuses both.

Practice mode runs on macOS and Linux. The library that runs the chain has no Windows version.

## Use it on a real chain

`oath new`, from the [command line tool](https://github.com/kushwahaamar-dev/oath/tree/main/packages/cli), prints this for you:

```json
{
  "mcpServers": {
    "oath": {
      "command": "npx",
      "args": [
        "-y",
        "https://github.com/kushwahaamar-dev/oath/releases/latest/download/oath-mcp.tgz"
      ],
      "env": {
        "OATH_ADDRESS": "<oath address>",
        "OATH_AGENT_KEY": "/path/to/agent.json"
      }
    }
  }
}
```

| Variable                 |                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| `OATH_ADDRESS`           | the oath                                                                                   |
| `OATH_AGENT_KEY`         | the agent's key file. It needs a little SOL for network fees, and `oath new` puts it there |
| `SOLANA_RPC_URL`         | which chain. Without it, devnet                                                            |
| `OATH_WEBSITES`          | for an oath that limits websites: the full list, separated by commas                       |
| `OATH_ALLOW_LOCAL_FETCH` | `1` lets `oath_fetch` reach addresses on your own machine or network                       |

## Tools

- `oath_status` says whom the agent may pay, how much is left and until when.
- `oath_check` says whether a payment would be allowed and, if not, why. It sends nothing.
- `oath_pay` pays someone on the list. With `send_anyway` it skips the check on this side, so you can watch the program itself refuse.
- `oath_fetch` gets a web page or an API. If the site asks for payment with [x402](https://www.x402.org), it pays from the purse and says what that cost.

A refusal comes back as one sentence, such as `The oath refused this: $6.00 is more than $5.00 per payment.` Payments are made one at a time, so each reports its own cost.

`oath_fetch` will not go to your own machine, your network or a cloud provider's internal addresses, and it checks every redirect. It looks a name up once to check it and again to connect, so a hostile website that changes its answer in between could get past that.
