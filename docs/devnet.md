# Oath on devnet

`scripts/prove.ts` did each of these once on Solana's public test network on 2026-12-25. The refused ones were sent on purpose, so that the chain itself shows the refusal.

The program there is the one in this repository. `solana program dump -u devnet 2Uvqbnt6kiaB7Y3AHhtS2FLWRFrJweRebtErSQE2kPmy oath.so` gives the bytes of `packages/sandbox/program/oath.so`, followed by zeros.

| What happened | Result | Transaction |
|---|---|---|
| A person and their agent sign an oath: $20 in all, $5 a payment, one shop | Done | [4WiWADfX](https://explorer.solana.com/tx/4WiWADfXzouFGiFY4eUY62cHcW3fkqZ7FxBvwTUMU85REHAH1ThuoKNr7vAPVms28e5o8noKg3w7bB67rCcuL8fX?cluster=devnet) |
| The person puts $20 in the purse and approves the oath | Done | [5RoncmnB](https://explorer.solana.com/tx/5RoncmnBrkgZZN7H6BaxPt5Ane7vtkDSkuk7UMZQwsM4CqZwW7y9qyjBzDNhBJF91fRykHd3hjaqaufk8vW1xFod?cluster=devnet) |
| The agent pays the shop $2 | Done | [4kXFGcSR](https://explorer.solana.com/tx/4kXFGcSRN8aY1oiaQEiF8bKdphsMfXrsEGp1Ksn3vq4zPie1z7JcRUzHESZ2u5xX6qHvfBiLENM9K4E1M5AtCcGu?cluster=devnet) |
| The agent tries to send $2 to a stranger | Refused: `RecipientNotAllowed` | [5jp9Ejtz](https://explorer.solana.com/tx/5jp9Ejtz5D9WBqdtctKKkd6hR614D7QkBuktGYbQH82f3icopxLAYgA3VMPghP2kKPjbZM35PgQyZvYByuFWpMrv?cluster=devnet) |
| The agent tries to pay the shop $6 at once | Refused: `PerTxCapExceeded` | [4L81NcsN](https://explorer.solana.com/tx/4L81NcsNEv9dMct46yhEwf5AA2MywBRa9nev3A623nkwmhLMRdLQsnSnnvCBBJCT24QyNd2E2ofXAW6ZjYVshyeb?cluster=devnet) |
| The agent hires a helper for up to $6 | Done | [3SGg9JL9](https://explorer.solana.com/tx/3SGg9JL9bi1PmWBxiGbetf9cguseJAZYGXRaopim6jn3ioKd7PyTbMzrRxR5c5NFJhjTty2qY8HTY1RK33rZFiXm?cluster=devnet) |
| The helper pays the shop $1 | Done | [2mgxjusP](https://explorer.solana.com/tx/2mgxjusPSzytU7aoVFtCqxyhqhq5eDnWnSvgGTNGNRU5VBrrxsyancZtNpKmuci9MJ9c1WpuU8tm5amDCScew8fD?cluster=devnet) |
| The agent buys a page for $0.50 over x402 | Done | [2SDV491P](https://explorer.solana.com/tx/2SDV491P3Ysm4UGVanXtkggbUted9uWvFSWCW7KAaeux9Hgct2zRSKyTGYzVbrV7nXzvsTHaNeihKoLEuvtHjT3z?cluster=devnet) |
| The person ends the oath, and the agent gets its stake back | Done | [DfAWTezx](https://explorer.solana.com/tx/DfAWTezxEWQFW7ALBU2xvouZWBRUbbApYAExhZXA4HBEAE3r4gmGw5zoxUrXZs7Kxx9PUHvTFFiBuKQHm4TMhN5?cluster=devnet) |
| The helper tries to go on | Refused: `ParentOathInactive` | [2QBZiM2n](https://explorer.solana.com/tx/2QBZiM2nS8kt166X245vu3DezWGSahXvgHvtXnGyxpf3JrpLtY3rEzBSt99tBKVQpitLk1nv4bfvH1UW8Y7Xaz9o?cluster=devnet) |
| Anyone gives the helper's unspent $5 back to the oath above | Done | [2oVBPynU](https://explorer.solana.com/tx/2oVBPynUGWS47SLpoRJD1wUy17d3yBqouZdpFxMg8Tst6cgBoHuiavw1pDQxwjn3vogZ9B3Z4zYQHusYPRqmChgU?cluster=devnet) |
| The person takes the rest of the money out and closes the purse | Done | [YKdYamxt](https://explorer.solana.com/tx/YKdYamxtdVbd5hxDeDWruC9VVdgCZXQct6mKbFhKZzhMafDRhGafPvqNvHpowqJ4umvPdyHhdkFibpBMm8zQrxc?cluster=devnet) |
| They sign a second oath | Done | [zifuqKL7](https://explorer.solana.com/tx/zifuqKL7Teq489pCFyc9ZmhV2Cb2hjPJ3xi3QGTMWm2WQ1nvRXGPCazATFi3ksJS9Kqnq8skzJQ5WAR8SFHSXsS?cluster=devnet) |
| The judge rules that 0.002 SOL of the stake goes to the person | Done | [5fsTp5tp](https://explorer.solana.com/tx/5fsTp5tpz5m41nbdBFAxdf4WENdNadUo9ZH7njfkga17i9CoZVa2QNhvEmKe2cdjQ5WJjVPqmAW8F7RZf49pw8TB?cluster=devnet) |
