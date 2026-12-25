/**
 * Does everything Oath can do once, on a real chain, and prints each
 * transaction as a row of a table. It stops at the first surprise.
 *
 *   node scripts/prove.ts --rpc <url> --keys <folder> [--out docs/devnet.md]
 *
 * The folder holds deployer.json (the upgrade authority, who also pays) and
 * oracle.json (the judge). Everyone else is made up on the spot.
 */
import { createShop } from "@oath-protocol/sandbox";
import {
  createOathFetch,
  DEFAULT_PROGRAM_ID,
  errorCodeIn,
  OathClient,
  oathTerms,
  openConnection,
  patient,
  readSettlement,
  usdc,
  waitForTransaction,
  X402_NETWORKS,
} from "@oath-protocol/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Keypair,
  type PublicKey,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import { toFacilitatorSvmSigner } from "@x402/svm";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    rpc: { type: "string" },
    keys: { type: "string" },
    out: { type: "string" },
  },
});
if (!values.rpc || !values.keys) {
  console.error("Usage: prove.ts --rpc <url> --keys <folder> [--out <file>]");
  process.exit(1);
}
const rpc = values.rpc;

// The x402 library makes its own connection, and has to wait for a busy node too.
globalThis.fetch = patient(globalThis.fetch);
const key = (name: string) =>
  Keypair.fromSecretKey(
    Uint8Array.from(
      JSON.parse(readFileSync(join(values.keys!, `${name}.json`), "utf8")),
    ),
  );

const deployer = key("deployer");
const judge = key("oracle");
const connection = openConnection(rpc);
const client = new OathClient({ connection });
const [user, agent, helper] = [0, 0, 0].map(() => Keypair.generate()) as [
  Keypair,
  Keypair,
  Keypair,
];
const shop = Keypair.generate().publicKey;
const thief = Keypair.generate().publicKey;

const rows: [what: string, signature: string, result: string][] = [];
const note = (what: string, signature: string, result = "done") => {
  rows.push([what, signature, result]);
  console.log(`${result.padEnd(22)} ${what}\n${" ".repeat(23)}${signature}`);
};
const expect = (what: string, got: unknown, wanted: unknown) => {
  if (got !== wanted) {
    throw new Error(`${what}: expected ${String(wanted)}, got ${String(got)}`);
  }
};

async function does(
  what: string,
  ixs: TransactionInstruction[],
  signers: Keypair[],
) {
  note(what, await client.send(ixs, signers));
}

/** Sends it without asking first, so the refusal itself is on the chain. */
async function refused(
  what: string,
  ix: TransactionInstruction,
  signer: Keypair,
  error: string,
) {
  const latest = await connection.getLatestBlockhash();
  const tx = new Transaction({ ...latest, feePayer: deployer.publicKey });
  tx.add(ix).sign(deployer, signer);
  const signature = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight: true,
  });
  const outcome = await waitForTransaction(
    connection,
    signature,
    latest.lastValidBlockHeight,
  );
  if (!outcome?.err) throw new Error(`${what} was not refused: ${signature}`);
  const landed = await connection.getTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  const logs = (landed?.meta?.logMessages ?? []).join("\n");
  expect(what, errorCodeIn(logs), error);
  note(what, signature, error);
}

const mint = await createMint(
  connection,
  deployer,
  deployer.publicKey,
  null,
  6,
);
const wallet = (owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner);
const dollars = async (owner: PublicKey) =>
  BigInt((await connection.getTokenAccountBalance(wallet(owner))).value.amount);
const oathAt = async (address: PublicKey) => {
  const oath = await client.fetchOath(address);
  if (!oath) throw new Error(`No oath at ${address.toBase58()}`);
  return oath;
};
const inOneHour = Math.floor(Date.now() / 1000) + 3600;

await client.send(
  [
    ...[user, agent, helper].map((who) =>
      SystemProgram.transfer({
        fromPubkey: deployer.publicKey,
        toPubkey: who.publicKey,
        lamports: 40_000_000,
      }),
    ),
    ...[user.publicKey, shop, thief].map((owner) =>
      createAssociatedTokenAccountIdempotentInstruction(
        deployer.publicKey,
        wallet(owner),
        owner,
        mint,
      ),
    ),
    createMintToInstruction(
      mint,
      wallet(user.publicKey),
      deployer.publicKey,
      usdc(40),
    ),
  ],
  [deployer],
);

if (!(await client.fetchConfig())) {
  await does(
    "The upgrade authority names the judge",
    [
      await client.buildInitializeConfigIx({
        authority: deployer.publicKey,
        judge: judge.publicKey,
        keeperFeeLamports: 50_000n,
        minStakeLamports: 1_000_000n,
      }),
    ],
    [deployer],
  );
}

const terms = (over: Partial<Parameters<typeof oathTerms>[0]> = {}) =>
  oathTerms({
    purpose: "Buy market data",
    recipients: [shop],
    actionTypes: ["Payment", "Delegate"],
    spendCap: usdc(20),
    perTxCap: usdc(5),
    stakeLamports: 5_000_000n,
    expiry: inOneHour,
    ...over,
  });

const hire = await client.buildCreateOathIx({
  user: user.publicKey,
  agent: agent.publicKey,
  terms: terms(),
});
await does(
  "A person and their agent sign an oath: $20 in all, $5 a payment, one shop",
  [hire.ix],
  [user, agent],
);
await does(
  "The person puts $20 in the purse and approves the oath",
  await client.buildFundPurseIxs({
    user: user.publicKey,
    oath: hire.oath,
    mint,
    amount: usdc(20),
  }),
  [user],
);

const purse = (await client.fetchPurse(user.publicKey, hire.oath))!.address;
const pay = async (
  recipient: PublicKey,
  amount: bigint,
  who = agent,
  oath = hire.oath,
) =>
  client.buildPayIx({
    agent: who.publicKey,
    oath,
    purse,
    mint,
    recipient,
    amount,
    chain: await client.fetchChain(await oathAt(oath)),
  });

await does(
  "The agent pays the shop $2",
  [await pay(shop, usdc(2))],
  [deployer, agent],
);
expect("The shop's money", await dollars(shop), usdc(2));
await refused(
  "The agent tries to send $2 to a stranger",
  await pay(thief, usdc(2)),
  agent,
  "RecipientNotAllowed",
);
await refused(
  "The agent tries to pay the shop $6 at once",
  await pay(shop, usdc(6)),
  agent,
  "PerTxCapExceeded",
);

const sub = await client.buildDelegateOathIx({
  delegator: agent.publicKey,
  subAgent: helper.publicKey,
  parentOath: hire.oath,
  terms: terms({ spendCap: usdc(6), perTxCap: usdc(2) }),
});
await does("The agent hires a helper for up to $6", [sub.ix], [agent, helper]);
await does(
  "The helper pays the shop $1",
  [await pay(shop, usdc(1), helper, sub.oath)],
  [deployer, helper],
);

// The official x402 library checks and settles this one, with its own
// connection to the chain. The agent pays no fee.
const cashier = toFacilitatorSvmSigner(
  await createKeyPairSignerFromBytes(deployer.secretKey),
  { defaultRpcUrl: rpc },
);
const page = createShop({
  signer: cashier,
  network: X402_NETWORKS.devnet,
  payTo: shop,
  mint,
  price: usdc("0.50"),
  description: "Market report",
  serve: () => Response.json({ report: "up 3%" }),
});
const bought = await createOathFetch({
  client,
  agent,
  oath: hire.oath,
  fetch: ((input, init) => page(new Request(input, init))) as typeof fetch,
})("https://shop.example/report");
const settled = readSettlement(bought);
if (bought.status !== 200 || !settled?.success) {
  throw new Error(`The x402 purchase failed: ${bought.status}`);
}
note("The agent buys a page for $0.50 over x402", settled.transaction);
expect("The shop's money", await dollars(shop), usdc("3.50"));

const bond = await connection.getBalance(agent.publicKey);
await does(
  "The person ends the oath, and the agent gets its stake back",
  [await client.buildRevokeOathIx(await oathAt(hire.oath))],
  [user],
);
expect(
  "The agent's stake",
  (await connection.getBalance(agent.publicKey)) - bond,
  5_000_000,
);
await refused(
  "The helper tries to go on",
  await pay(shop, usdc(1), helper, sub.oath),
  helper,
  "ParentOathInactive",
);
await does(
  "Anyone gives the helper's unspent $5 back to the oath above",
  [await client.buildSettleDelegationIx(await oathAt(sub.oath))],
  [deployer],
);
expect("Budget used", (await oathAt(hire.oath)).spent, usdc("3.50"));
await does(
  "The person takes the rest of the money out and closes the purse",
  await client.buildClosePurseIxs({
    user: user.publicKey,
    oath: hire.oath,
  }),
  [user],
);
expect("The person's money", await dollars(user.publicKey), usdc("36.50"));

const second = await client.buildCreateOathIx({
  user: user.publicKey,
  agent: agent.publicKey,
  terms: terms(),
});
await does("They sign a second oath", [second.ix], [user, agent]);
await does(
  "The judge rules that 0.002 SOL of the stake goes to the person",
  await client.buildSlashIxs({
    ...(await oathAt(second.oath)),
    slasher: deployer.publicKey,
    amount: 2_000_000n,
    evidenceHash: createHash("sha256").update("The report was empty").digest(),
    judgeSecretKey: judge.secretKey,
  }),
  [deployer],
);
expect("The oath", (await oathAt(second.oath)).status, "Slashed");

if (values.out) {
  const link = (signature: string) =>
    `[${signature.slice(0, 8)}](https://explorer.solana.com/tx/${signature}?cluster=devnet)`;
  writeFileSync(
    values.out,
    `# Oath on devnet

\`scripts/prove.ts\` did each of these once on Solana's public test network on ${new Date().toISOString().slice(0, 10)}. The refused ones were sent on purpose, so that the chain itself shows the refusal.

The program there is the one in this repository. \`solana program dump -u devnet ${DEFAULT_PROGRAM_ID.toBase58()} oath.so\` gives the bytes of \`packages/sandbox/program/oath.so\`, followed by zeros.

| What happened | Result | Transaction |
|---|---|---|
${rows.map(([what, signature, result]) => `| ${what} | ${result === "done" ? "Done" : `Refused: \`${result}\``} | ${link(signature)} |`).join("\n")}
`,
  );
}
