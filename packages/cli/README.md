# oath

The command line for the person who owns the money. You set the limits and put money in a purse that stays yours. The agent gets a key that can only spend inside those limits.

```
npm install -g https://github.com/kushwahaamar-dev/oath/releases/latest/download/oath-cli.tgz
oath --help
```

Or run it without installing: put `npx -y` in front of the same address.

## Open an oath

```
oath new --pay <address> --budget 20 --each 5 --days 7 --test-dollars
```

This lets the agent pay one address up to $5 at a time and $20 in all, for a week. It makes the agent's key, puts the budget in a purse, and ends by printing the settings to paste into Claude Code, Claude Desktop or Cursor.

| Option            |                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `--pay`           | who may be paid. Repeat it for more, up to 16                                                         |
| `--budget`        | dollars in all                                                                                        |
| `--each`          | dollars per payment                                                                                   |
| `--days`          | how long it lasts, 365 at most                                                                        |
| `--website`       | limit which websites may be paid. Repeat it for more                                                  |
| `--allow-helpers` | let the agent hire other agents, with money from its own budget                                       |
| `--mint`          | which token to use. Without it, USDC                                                                  |
| `--test-dollars`  | make pretend dollars, ten times the budget, so there are some left for `oath add`. Refused on mainnet |
| `--agent-key`     | where the agent's key is, or where to put a new one. Without it, `~/.config/oath/`                    |
| `--stake`         | the agent's deposit in SOL, 0.01 unless you say otherwise                                             |

If a step fails after the oath was opened, the message names the oath and says how to take everything back.

## Afterwards

```
oath list                        your oaths
oath show <oath>                 its limits, what is spent, what the purse holds
oath add <oath> 5                put $5 more in the purse
oath raise <oath> --budget 30    raise a limit: --budget, --each, --pay or --days
oath end <oath>                  end it and take all the money back

oath check <oath> <recipient> 6  would this payment be allowed? Exits with 1 if not
oath pay <oath> <recipient> 2    make a payment as the agent
```

Limits can only be raised. To lower one, end the oath and open another. `--days` counts from today, and the agent's key has to sign too, because its deposit waits until the oath ends.

`pay` and `raise --days` look for the agent's key in `~/.config/oath/`. Use `--agent-key <file>` or `OATH_AGENT_KEY` if it is somewhere else.

The chain stores only a fingerprint of the website list. If your oath has one, put the full list in `OATH_WEBSITES`, separated by commas, before you use `check` or `pay`.

`end` does everything in one transaction. If that fails, it goes step by step and takes the money first, which needs nothing from the Oath program. It says what worked and what didn't, and you can run it again.

## Which key, which chain

Your key is the Solana CLI's own, `~/.config/solana/id.json`, unless you give `--keypair <file>`. The chain is devnet unless you give `--url devnet|mainnet|localhost|<address>` or set `SOLANA_RPC_URL`. Every command takes `--json`.

## Chores for anyone

`oath keep` does two things that any key may do for any oath. It returns the deposit of oaths that ended more than a day ago, which earns the small fee the oath set aside for this. And when a hired agent's oath is over, it hands the unspent budget back to the agent that hired it.

It does one round. With `--watch` it repeats every 30 seconds (`--every <seconds>`), carries on after a round that fails, and stops at Ctrl-C once its round is finished.
