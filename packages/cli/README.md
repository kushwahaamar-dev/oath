# oath

The command line for the person who owns the money. You set the limits, put money in a purse that stays yours, and give an agent a key that can only spend inside those limits.

## Install

The packages are shared as files and are not on npm. Use the URL of `oath-cli.tgz`:

```
npx -y <url>/oath-cli.tgz --help
npm install -g <url>/oath-cli.tgz     # then run: oath
```

## Keys and chain

Your key defaults to the Solana CLI's own file, `~/.config/solana/id.json`. Every command takes `--keypair <file>`, `--url <devnet|mainnet|localhost|address>` (default: `SOLANA_RPC_URL`, else devnet) and `--json`. Put these after the command name. An unknown flag, a bad number or a bad address gives one sentence and a non-zero exit.

## Open an oath

```
oath new --pay <address> --budget 20 --each 5 --days 7 --test-dollars
```

`--pay` can be repeated. `--website shop.com` limits which sites the agent may pay (repeatable), and `--allow-helpers` lets the agent hire sub-agents. `--mint <address>` names the money. Without it, devnet and mainnet use their USDC. `--test-dollars` makes a pretend token on devnet or a local chain and refuses on mainnet. If no `--agent-key <file>` is given, a key is made under `~/.config/oath/` with mode 600. `--stake <SOL>` sets the agent's deposit (default 0.01).

It sends your money to a purse at an address worked out from you and the oath. You own that account. The oath can spend only what you approved. The output ends with the MCP configuration to paste into Claude Code, Claude Desktop or Cursor (see `oath-mcp`).

## Everything else

```
oath show <oath>              limits, what is spent, what the purse holds, sub-oaths
oath list                     your oaths
oath add <oath> 5             put more money in the purse
oath raise <oath> --budget 30 --each 8 --days 10 --pay <address>
oath end <oath>               end it and take all the money back
oath check <oath> <recipient> 6      as the agent: would this be allowed?
oath pay <oath> <recipient> 2 --agent-key agent.json
oath keep --once              chores anyone may do (below)
```

An oath whose end date has passed is shown as `Expired`, never `Active`. A sub-oath under an oath that ended is shown as `Stopped`.

`raise` only raises: a lower budget, a lower per-payment limit or an earlier end date is refused. `--days` counts from now.

`end` ends the oath and closes the purse, moving the money to your wallet, in one transaction. The purse steps are plain token instructions. If ending the oath fails, it sends them alone, so the money comes back anyway, and then exits non-zero and says what failed.

`keep` does what the old keeper did, for anyone's oaths: return the stake of oaths that expired more than a day ago (you earn the program's fee), stop sub-oaths whose parent ended, and settle finished sub-oaths. `--watch` repeats every 30 seconds (`--every <seconds>`). It needs a key with a little SOL for fees.

## Tests

```
npx vitest run packages/cli
```

They run every command against the in-memory chain.
