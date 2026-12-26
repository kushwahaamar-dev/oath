# @oath-protocol/sdk

TypeScript client for the Oath program on Solana.

An agent spends from a purse: an ordinary token account its owner holds. The owner approves the oath as delegate for a set amount. The agent signs `pay`, and the program checks the oath before the money moves.

```
npm install https://github.com/kushwahaamar-dev/oath/releases/latest/download/oath-sdk.tgz
```

```ts
import {
  OathClient,
  checkPayment,
  formatUsdc,
  loadSpending,
  openConnection,
  usdc,
} from "@oath-protocol/sdk";

const client = new OathClient({
  connection: openConnection("https://api.devnet.solana.com"),
});
const spending = await loadSpending(client, oathAddress);
const verdict = checkPayment(spending, { recipient, amount: usdc("2.50") });
console.log(
  verdict.allowed
    ? `ok, ${formatUsdc(verdict.remaining)} left`
    : verdict.message,
);
```

## What is in it

- `OathClient`: reads accounts and builds every instruction of the program (`buildCreateOathIx`, `buildFundPurseIxs`, `buildClosePurseIxs`, `buildPayIx`, `buildDelegateOathIx`, `buildRevokeOathIx`, and the rest).
- `usdc`, `formatUsdc`, `oathTerms`: amounts and terms in readable form.
- `DomainMerkleTree`: the website list. `narrow` gives a sub-oath a smaller list.
- `loadSpending`, `checkPayment`, `payFromPurse`, `refusalMessage`: what an agent needs to pay, with refusals as sentences in dollars.
- `createOathFetch`, `OathPaymentScheme`: pay x402 requests from the purse. A shop using the official x402 library accepts them with `acceptOathPayments`.
- `openConnection`, `waitForTransaction`: public nodes turn away anyone who asks a lot. These wait their turn.
- `withOathGuard`, `errorCodeIn`, `verifyActionScope`: run the program's checks locally and name its errors.

Money amounts are in the token's smallest unit and assume six decimals, like USDC.

## Tests

```
npx vitest run packages/sdk tests
```

The SDK tests cover what the SDK does itself. `tests/program` checks the program.
