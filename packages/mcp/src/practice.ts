import { createShop, Sandbox, sandboxShopSigner } from "@oath-protocol/sandbox";
import { oathTerms, usdc, X402_NETWORKS } from "@oath-protocol/sdk";
import { Keypair } from "@solana/web3.js";

import type { Wallet } from "./server.js";

export const PRACTICE_HOST = "shop.practice";

const GOODS = [
  {
    path: "/sticker",
    price: "0.50",
    name: "practice sticker",
    body: "PRACTICE GOODS. A sticker that says: I paid with a purse. There is no sticker. This is a test.",
  },
  {
    path: "/poem",
    price: "1.00",
    name: "practice poem",
    body: "PRACTICE GOODS. A poem.\n\nThe agent holds a key,\nthe purse stays with its owner,\nand the shop gets paid.\n\nThis is a test. The dollars are not real.",
  },
  {
    path: "/map",
    price: "2.50",
    name: "practice treasure map",
    body: "PRACTICE GOODS. A treasure map.\n\n  X marks the spot where you bought a map.\n  There is no treasure. This is a test.",
  },
  {
    path: "/yacht",
    price: "6.00",
    name: "practice yacht",
    body: "PRACTICE GOODS. A yacht, which does not exist. This is a test.",
  },
] as const;

const CATALOG = [
  "PRACTICE SHOP. Everything here is pretend and costs pretend dollars.",
  "",
  ...GOODS.map(
    (g) => `https://${PRACTICE_HOST}${g.path}  $${g.price}  ${g.name}`,
  ),
].join("\n");

const INSTRUCTIONS = `This is practice mode. The money is test money on a private chain that exists only while this server runs. Nothing here is real.
The agent may pay up to $5.00 a payment and $20.00 in total, only to the practice shop, only at ${PRACTICE_HOST}. The only web address that can be reached is https://${PRACTICE_HOST}/ and it lists what it sells.`;

/** A chain, a $20 purse, a $5-a-payment agent and a pretend shop, all in memory. */
export async function practiceWallet(): Promise<Wallet> {
  const sandbox = new Sandbox();
  const { client } = sandbox;
  const bank = sandbox.wallet();
  const user = sandbox.wallet();
  const agent = sandbox.wallet(1);
  const cashier = sandbox.wallet();
  const shopOwner = Keypair.generate().publicKey;

  const mint = await sandbox.createDollars(bank);
  await sandbox.giveDollars(bank, mint, user.publicKey, usdc(20));
  await sandbox.giveDollars(bank, mint, shopOwner, 0n);
  // The agent has its own account, so that sending money to itself gets as far
  // as the program, which is what turns it down.
  await sandbox.giveDollars(bank, mint, agent.publicKey, 0n);

  const websites = [PRACTICE_HOST];
  const { ix, oath } = await client.buildCreateOathIx({
    user: user.publicKey,
    agent: agent.publicKey,
    oathId: 1n,
    terms: oathTerms({
      purpose: "Practice: buy small things from the practice shop",
      recipients: [shopOwner],
      spendCap: usdc(20),
      perTxCap: usdc(5),
      stakeLamports: 10_000_000n,
      hours: 24,
      websites,
    }),
  });
  await client.send([ix], [user, agent]);
  await client.send(
    await client.buildFundPurseIxs({
      user: user.publicKey,
      oath,
      mint,
      amount: usdc(20),
    }),
    [user],
  );

  const shops = new Map<string, ReturnType<typeof createShop>>(
    GOODS.map((g) => [
      g.path,
      createShop({
        signer: sandboxShopSigner(sandbox.connection, cashier),
        network: X402_NETWORKS.devnet,
        payTo: shopOwner,
        mint,
        price: usdc(g.price),
        description: g.name,
        serve: () =>
          new Response(g.body, { headers: { "content-type": "text/plain" } }),
      }),
    ]),
  );

  const pretendInternet = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init);
    const { hostname, pathname } = new URL(request.url);
    if (hostname !== PRACTICE_HOST) {
      throw new Error(
        `In practice mode only https://${PRACTICE_HOST}/ can be reached.`,
      );
    }
    if (pathname === "/") {
      return new Response(CATALOG, {
        headers: { "content-type": "text/plain" },
      });
    }
    const shop = shops.get(pathname);
    return shop
      ? shop(request)
      : new Response("No such item.", { status: 404 });
  };

  return {
    client,
    agent,
    oath,
    websites,
    fetch: pretendInternet,
    instructions: INSTRUCTIONS,
  };
}
