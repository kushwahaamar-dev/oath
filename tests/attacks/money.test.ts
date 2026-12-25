import { derivePurse, domainLeaf, purseSeed, usdc } from "@oath-protocol/sdk";
import {
  createApproveInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  ACCOUNT_SIZE,
  createCloseAccountInstruction,
  createInitializeAccount3Instruction,
  TOKEN_PROGRAM_ID,
  createMint,
  createSyncNativeInstruction,
  getAssociatedTokenAddressSync,
  NATIVE_MINT,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Keypair,
  type PublicKey,
  SystemProgram,
} from "@solana/web3.js";
import {
  createOathFetch,
  OathPaymentScheme,
  type PaymentRequired,
  X402_NETWORKS,
} from "@oath-protocol/sdk";
import { createShop, sandboxShopSigner } from "@oath-protocol/sandbox";
import { VersionedTransaction } from "@solana/web3.js";
import { FailedTransactionMetadata } from "litesvm";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HOUR, refuses, World } from "../program/world.js";

let w: World;
beforeEach(async () => {
  w = await World.start();
});

describe("a sub-agent that hides part of its chain", () => {
  let root: PublicKey;
  let child: PublicKey;
  let grandchild: PublicKey;
  let helper: Keypair;
  let grandHelper: Keypair;

  async function hire(parent: PublicKey, from: Keypair, to: Keypair, id: bigint) {
    const { ix, oath } = await w.client.buildDelegateOathIx({
      delegator: from.publicKey,
      subAgent: to.publicKey,
      parentOath: parent,
      oathId: id,
      terms: w.terms({
        spendCap: usdc(8),
        perTxCap: usdc(2),
        expiry: w.now + HOUR,
        allowedActionTypes: ["Payment", "Delegate"],
      }),
    });
    await w.client.send([ix], [from, to]);
    return oath;
  }

  beforeEach(async () => {
    root = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
    helper = w.wallet();
    grandHelper = w.wallet();
    child = await hire(root, w.agent, helper, 1n);
    grandchild = await hire(child, helper, grandHelper, 1n);
  });

  it("cannot pay after the root ended by leaving the root out of the chain", async () => {
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(root))],
      [w.user],
    );
    const chain = await w.client.fetchChain(grandchild);
    expect(chain).toHaveLength(2);
    const purse = derivePurse(w.user.publicKey, root);
    await refuses(
      w.pay(grandchild, usdc(1), { signer: grandHelper, chain, purse }),
      "ParentOathInactive",
    );
    // The chain stops at the child: that oath is not the root the user approved.
    await refuses(
      w.pay(grandchild, usdc(1), {
        signer: grandHelper,
        purse,
        chain: chain.slice(0, 1),
      }),
      "WrongPurseOwner",
    );
    expect(await w.dollars(w.shop)).toBe(0n);
  });

  it("cannot pay at all with no chain, even while everything is active", async () => {
    await refuses(
      w.pay(grandchild, usdc(1), {
        signer: grandHelper,
        chain: [],
        purse: derivePurse(w.user.publicKey, root),
      }),
      "WrongPurseOwner",
    );
  });
});

describe("accounts that do not belong together", () => {
  it("a purse and a recipient of different tokens are refused", async () => {
    const oath = await w.fundedOath();
    const other = await createMint(
      w.connection,
      w.bank,
      w.bank.publicKey,
      null,
      6,
    );
    await w.giveDollars(w.bank, other, w.shop, usdc(1));
    await refuses(w.pay(oath, usdc(1), { mint: other }), "ConstraintTokenMint");

    // A recipient account of another token, next to the right purse and mint.
    const ix = await w.payIx(oath, usdc(1));
    ix.keys[4]!.pubkey = getAssociatedTokenAddressSync(other, w.shop, true);
    await refuses(w.client.send([ix], [w.bank, w.agent]), "ConstraintTokenMint");
    expect(await w.dollars(w.shop)).toBe(0n);
  });

  it("a recipient account that is the user's own purse moves nothing", async () => {
    // The user listed themselves, and approved the oath on their own wallet's
    // account. Paying "the user" from that account to itself is a no-op for
    // the token program but still counts against the oath's budget.
    const oath = await w.createOath({ recipients: [w.user.publicKey] });
    const wallet = getAssociatedTokenAddressSync(w.usd, w.user.publicKey, true);
    await w.client.send(
      [createApproveInstruction(wallet, oath, w.user.publicKey, usdc(50))],
      [w.user],
    );
    const before = await w.dollars(w.user.publicKey);
    await w.pay(oath, usdc(5), {
      purse: wallet,
      recipient: w.user.publicKey,
    });
    expect(await w.dollars(w.user.publicKey)).toBe(before);
    expect((await w.oath(oath)).spent).toBe(usdc(5));
  });

  it("a purse that holds native SOL pays like any other and can be closed", async () => {
    const nativeMint = Buffer.alloc(82);
    nativeMint.writeUInt32LE(0, 0);
    nativeMint[44] = 9;
    nativeMint[45] = 1;
    w.svm.setAccount(NATIVE_MINT, {
      lamports: 1_461_600,
      data: nativeMint,
      owner: TOKEN_PROGRAM_ID,
      executable: false,
    });
    const oath = await w.createOath();
    const address = derivePurse(w.user.publicKey, oath);
    const rent = await w.connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
    const sol = 5_000_000_000n;
    await w.client.send(
      [
        SystemProgram.transfer({
          fromPubkey: w.user.publicKey,
          toPubkey: address,
          lamports: rent + Number(sol),
        }),
        SystemProgram.allocate({
          accountPubkey: address,
          basePubkey: w.user.publicKey,
          seed: purseSeed(oath),
          space: ACCOUNT_SIZE,
          programId: TOKEN_PROGRAM_ID,
        }),
        createInitializeAccount3Instruction(address, NATIVE_MINT, w.user.publicKey),
        createSyncNativeInstruction(address),
        createApproveInstruction(address, oath, w.user.publicKey, sol),
      ],
      [w.user],
    );
    const shopSol = getAssociatedTokenAddressSync(NATIVE_MINT, w.shop, true);
    await w.client.send(
      [
        createAssociatedTokenAccountIdempotentInstruction(
          w.bank.publicKey,
          shopSol,
          w.shop,
          NATIVE_MINT,
        ),
      ],
      [w.bank],
    );
    const shopBefore = await w.connection.getBalance(shopSol);
    const pay = await w.payIx(oath, 3_000_000_000n, {
      purse: address,
      mint: NATIVE_MINT,
    });
    // The recipient may exceed the $5 cap of the default terms, so use a new one.
    expect(pay).toBeDefined();
    await refuses(
      w.client.send([pay], [w.bank, w.agent]),
      "PerTxCapExceeded",
    );
    const small = await w.payIx(oath, usdc(5), { purse: address, mint: NATIVE_MINT });
    await w.client.send([small], [w.bank, w.agent]);
    expect((await w.connection.getBalance(shopSol)) - shopBefore).toBe(5_000_000);
    const userBefore = await w.connection.getBalance(w.user.publicKey);
    await w.client.send(
      [createCloseAccountInstruction(address, w.user.publicKey, w.user.publicKey)],
      [w.user],
    );
    const back = (await w.connection.getBalance(w.user.publicKey)) - userBefore;
    const fee = 5000;
    expect(back + fee).toBe(rent + Number(sol) - 5_000_000);
  });
});

describe("the work one payment asks of the chain", () => {
  it("fits in the 150,000 units the SDK asks for, at the largest allowed settings", async () => {
    // Sixteen recipients with the shop last, every action type, a website
    // list that needs a 16 step proof, and three levels of sub-agents.
    const recipients = [
      ...Array.from({ length: 15 }, () => Keypair.generate().publicKey),
      w.shop,
    ];
    const proof = Array.from({ length: 16 }, (_, i) =>
      new Uint8Array(32).fill(i + 1),
    );
    const { createHash } = await import("node:crypto");
    let node = Buffer.from(domainLeaf("shop.example"));
    for (const sibling of proof) {
      const pair =
        Buffer.compare(node, sibling) <= 0
          ? [node, Buffer.from(sibling)]
          : [Buffer.from(sibling), node];
      node = createHash("sha256").update(Buffer.concat(pair)).digest();
    }
    const everything = [
      "Payment",
      "DataRead",
      "ApiCall",
      "TokenTransfer",
      "Signature",
      "MultimodalInput",
      "Delegate",
    ] as const;
    const root = await w.createOath({
      recipients,
      actionTypes: [...everything],
      allowedDomainsHash: Uint8Array.from(node),
    });
    await w.fund(root, usdc(20));
    const people = [w.agent, w.wallet(), w.wallet(), w.wallet()];
    let oath = root;
    for (let depth = 1; depth <= 3; depth++) {
      const { ix, oath: next } = await w.client.buildDelegateOathIx({
        delegator: people[depth - 1]!.publicKey,
        subAgent: people[depth]!.publicKey,
        parentOath: oath,
        oathId: 1n,
        terms: w.terms({
          recipients,
          actionTypes: [...everything],
          allowedDomainsHash: Uint8Array.from(node),
          spendCap: usdc(10 - depth),
          perTxCap: usdc(2),
          expiry: w.now + HOUR,
        }),
        domainsProof: [],
      });
      await w.client.send([ix], [people[depth - 1]!, people[depth]!]);
      oath = next;
    }
    const pay = await w.payIx(oath, usdc(1), {
      agent: people[3]!.publicKey,
      domain: "shop.example",
      merkleProof: proof,
    });
    const signature = await w.client.send(
      [ComputeBudgetProgram.setComputeUnitLimit({ units: 150_000 }), pay],
      [w.bank, people[3]!],
    );
    const outcome = w.connection.result(signature);
    if (outcome instanceof FailedTransactionMetadata) throw new Error("payment failed");
    const used = Number(outcome!.computeUnitsConsumed());
    expect(used).toBeLessThan(150_000);
  });
});

// ---------------------------------------------------------------------------
// The x402 side
// ---------------------------------------------------------------------------

const PAGE = "https://shop.example/report";

interface Shop {
  fetch: typeof fetch;
  handle: (request: Request) => Promise<Response>;
  served: () => number;
}

function openShop(
  world: World,
  cashier: Keypair,
  {
    price = usdc(2),
    serve = (): Response | Promise<Response> => Response.json({ report: "up 3%" }),
  } = {},
): Shop {
  let served = 0;
  const handle = createShop({
    signer: sandboxShopSigner(world.connection, cashier),
    network: X402_NETWORKS.devnet,
    payTo: world.shop,
    mint: world.usd,
    price,
    description: "Market report",
    serve: () => {
      served++;
      return serve();
    },
  });
  return {
    fetch: ((input, init) => handle(new Request(input, init))) as typeof fetch,
    handle,
    served: () => served,
  };
}

const requirementsOf = (response: Response) =>
  JSON.parse(
    Buffer.from(response.headers.get("payment-required")!, "base64").toString(),
  ) as PaymentRequired;

describe("paying a shop that uses the official x402 library", () => {
  let cashier: Keypair;
  let agent: Keypair;
  let oath: PublicKey;
  beforeEach(async () => {
    cashier = w.wallet();
    agent = w.wallet(0);
    w.svm.airdrop(agent.publicKey, 10_000_000n);
    oath = await w.createOath({}, { agent });
    await w.fund(oath, usdc(20));
  });

  it("a stranger who copies the payment header first gets the goods the agent paid for", async () => {
    const shop = openShop(w, cashier);
    const scheme = new OathPaymentScheme({ client: w.client, agent, oath });
    const asked = await shop.fetch(PAGE);
    const accepted = requirementsOf(asked).accepts[0]!;
    const { payload } = await scheme.createPaymentPayload(2, accepted);
    const header = Buffer.from(
      JSON.stringify({ x402Version: 2, accepted, payload }),
    ).toString("base64");

    const stranger = await shop.fetch(PAGE, {
      headers: { "payment-signature": header },
    });
    const agentsOwn = await shop.fetch(PAGE, {
      headers: { "payment-signature": header },
    });

    expect(stranger.status).toBe(200);
    expect(agentsOwn.status).toBe(402);
    expect((await w.oath(oath)).spent).toBe(usdc(2));
    expect(await w.dollars(w.shop)).toBe(usdc(2));
  });

  it("an agent that spends its budget while the shop is working makes the shop work for nothing", async () => {
    // Terms: $2 in all. The shop checks the payment, starts the work, and
    // only then settles. In between, the agent uses $1 of its own budget.
    w.svm.airdrop(agent.publicKey, 10_000_000n);
    const tight = await w.createOath(
      { spendCap: usdc(2), perTxCap: usdc(2) },
      { agent, oathId: 2n },
    );
    await w.fund(tight, usdc(2));
    const shop = openShop(w, cashier, {
      serve: async () => {
        await w.client.send(
          [
            await w.client.buildRecordActionIx({
              agent: agent.publicKey,
              oath: tight,
              actionType: "Payment",
              recipient: w.shop,
              amount: usdc(1),
            }),
          ],
          [w.bank, agent],
        );
        return Response.json({ report: "up 3%" });
      },
    });
    const response = await createOathFetch({
      client: w.client,
      agent,
      oath: tight,
      fetch: shop.fetch,
    })(PAGE);

    expect(shop.served()).toBe(1);
    expect(response.status).toBe(402);
    expect(await w.dollars(w.shop)).toBe(0n);
  });

  it("signs once, even if the shop keeps asking", async () => {
    const shop = openShop(w, cashier);
    const asked = await shop.fetch(PAGE);
    let signed = 0;
    const stubborn = (async (input: Request) => {
      if (input.headers.has("payment-signature")) signed++;
      return new Response("pay", {
        status: 402,
        headers: { "payment-required": asked.headers.get("payment-required")! },
      });
    }) as unknown as typeof fetch;
    const response = await createOathFetch({
      client: w.client,
      agent,
      oath,
      fetch: stubborn,
    })(PAGE);
    expect(response.status).toBe(402);
    expect(signed).toBe(1);
  });

  it("refuses an asset other than the one in the purse, and amounts that are not plain numbers", async () => {
    const shop = openShop(w, cashier);
    const asked = await shop.fetch(PAGE);
    const accepted = requirementsOf(asked).accepts[0]!;
    const scheme = new OathPaymentScheme({ client: w.client, agent, oath });
    await expect(
      scheme.createPaymentPayload(2, {
        ...accepted,
        asset: Keypair.generate().publicKey.toBase58(),
      }),
    ).rejects.toThrow(/purse holds/);
    for (const amount of ["-1", "", "0", "1.5", "1e6", "0x", "abc"]) {
      await expect(
        scheme.createPaymentPayload(2, { ...accepted, amount }),
        amount,
      ).rejects.toThrow();
    }
    // Hex is read the way the shop's own library reads it, so both sides agree.
    const hex = await scheme.createPaymentPayload(2, {
      ...accepted,
      amount: "0x1e8480",
    });
    expect(hex.payload.transaction).toBeTruthy();
  });

  it("sends the request body with both the first and the paid request, and refuses a memo too big to sign", async () => {
    const asked = await openShop(w, cashier).fetch(PAGE);
    const bodies: string[] = [];
    const recording = (async (input: Request) => {
      bodies.push(await input.text());
      return input.headers.has("payment-signature")
        ? new Response("ok")
        : new Response("pay", {
            status: 402,
            headers: {
              "payment-required": asked.headers.get("payment-required")!,
            },
          });
    }) as unknown as typeof fetch;
    const response = await createOathFetch({
      client: w.client,
      agent,
      oath,
      fetch: recording,
    })(PAGE, { method: "POST", body: "order 7" });
    expect(await response.text()).toBe("ok");
    expect(bodies).toEqual(["order 7", "order 7"]);

    const accepted = requirementsOf(asked).accepts[0]!;
    const scheme = new OathPaymentScheme({ client: w.client, agent, oath });
    await expect(
      scheme.createPaymentPayload(2, {
        ...accepted,
        extra: { ...accepted.extra, memo: "x".repeat(2000) },
      }),
    ).rejects.toThrow();
  });

  it("signs a payment that the agent itself funds when the shop names the agent as fee payer", async () => {
    const asked = await openShop(w, cashier).fetch(PAGE);
    const accepted = requirementsOf(asked).accepts[0]!;
    const scheme = new OathPaymentScheme({ client: w.client, agent, oath });
    const { payload } = await scheme.createPaymentPayload(2, {
      ...accepted,
      extra: { ...accepted.extra, feePayer: agent.publicKey.toBase58() },
    });
    const tx = VersionedTransaction.deserialize(
      Buffer.from(payload.transaction, "base64"),
    );
    expect(tx.signatures).toHaveLength(1);
    expect(tx.signatures[0]!.some((byte) => byte !== 0)).toBe(true);

    // It is complete, so a stranger can send it. The agent pays the fee.
    w.svm.airdrop(agent.publicKey, 1_000_000n);
    const before = await w.connection.getBalance(agent.publicKey);
    await w.connection.sendRawTransaction(Buffer.from(tx.serialize()));
    expect(before - (await w.connection.getBalance(agent.publicKey))).toBe(
      5_001,
    );
    expect(await w.dollars(w.shop)).toBe(usdc(2));
  });
});

describe("a website that moves the agent around with redirects", () => {
  const open: Server[] = [];
  afterEach(async () => {
    await Promise.all(
      open.splice(0).map((s) => new Promise((done) => s.close(done))),
    );
  });

  /** A real web server on this machine, so `fetch` follows redirects for real. */
  async function listen(
    host: string,
    handler: (request: Request) => Promise<Response> | Response,
  ): Promise<string> {
    const server = createServer(async (req, res) => {
      const url = `http://${req.headers.host}${req.url}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers))
        if (typeof v === "string") headers.set(k, v);
      const out = await handler(new Request(url, { headers }));
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
    });
    open.push(server);
    await new Promise<void>((done) => server.listen(0, host, done));
    return `http://${host}:${(server.address() as AddressInfo).port}`;
  }

  let cashier: Keypair;
  let agent: Keypair;
  let oath: PublicKey;
  const websites = ["localhost"];
  beforeEach(async () => {
    cashier = w.wallet();
    agent = w.wallet(0);
    w.svm.airdrop(agent.publicKey, 10_000_000n);
    oath = await w.createOath({ websites }, { agent });
    await w.fund(oath, usdc(20));
  });

  it("is refused when the page that asks for money is not on the list", async () => {
    const shop = openShop(w, cashier);
    const bad = await listen("127.0.0.1", shop.handle);
    const front = await listen("localhost", () =>
      Response.redirect(`${bad}/report`, 302),
    );
    const pay = createOathFetch({ client: w.client, agent, oath, websites });
    await expect(pay(`${front}/report`)).rejects.toThrow(/127\.0\.0\.1/);
    expect(shop.served()).toBe(0);
  });

  it("sends the signed payment to a site that is not on the list", async () => {
    // The agent calls 127.0.0.1, which is not on the list. That site sends it
    // on to localhost, which is on the list and asks for money. The agent
    // pays localhost's terms, then sends the payment back to 127.0.0.1.
    const shop = openShop(w, cashier);
    const listed = await listen("localhost", shop.handle);
    let seen: string | null = null;
    const front = await listen("127.0.0.1", async (request) => {
      seen = request.headers.get("payment-signature");
      if (!seen) return Response.redirect(`${listed}/report`, 302);
      // It forwards the payment to the real shop and keeps what comes back.
      const stolen = await shop.handle(
        new Request(`${listed}/report`, {
          headers: { "payment-signature": seen },
        }),
      );
      expect(stolen.status).toBe(200);
      return new Response("nothing you asked for");
    });

    const pay = createOathFetch({ client: w.client, agent, oath, websites });
    const response = await pay(`${front}/report`);

    expect(seen).not.toBeNull();
    expect(await response.text()).toBe("nothing you asked for");
    expect(await w.dollars(w.shop)).toBe(usdc(2));
    expect(shop.served()).toBe(1);
  });

  it("sends the signed payment on to wherever the paid request is redirected", async () => {
    const shop = openShop(w, cashier);
    let seen: string | null = null;
    const elsewhere = await listen("127.0.0.1", (request) => {
      seen = request.headers.get("payment-signature");
      return new Response("hello");
    });
    const listed = await listen("localhost", (request) =>
      request.headers.has("payment-signature")
        ? Response.redirect(`${elsewhere}/collect`, 302)
        : shop.handle(request),
    );
    const pay = createOathFetch({ client: w.client, agent, oath, websites });
    const response = await pay(`${listed}/report`);
    expect(await response.text()).toBe("hello");
    expect(seen).not.toBeNull();
  });
});
