import { createShop, sandboxShopSigner } from "@oath-protocol/sandbox";
import {
  createOathFetch,
  OathPaymentScheme,
  OathViolationError,
  type PaymentRequired,
  readSettlement,
  usdc,
  X402_NETWORKS,
} from "@oath-protocol/sdk";
import type { Keypair, PublicKey } from "@solana/web3.js";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { ExactSvmScheme } from "@x402/svm/exact/facilitator";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { World } from "./program/world.js";

const PAGE = "https://shop.example/report";

let w: World;
let cashier: Keypair;
let agent: Keypair;
let served: number;
beforeEach(async () => {
  w = await World.start();
  cashier = w.wallet();
  agent = w.wallet(0);
  served = 0;
});

/** A shop run by the official x402 library. */
function shopkeeper({
  price = usdc(2),
  payTo = w.shop,
  work = async () => {},
} = {}) {
  return createShop({
    signer: sandboxShopSigner(w.connection, cashier),
    network: X402_NETWORKS.devnet,
    payTo,
    mint: w.usd,
    price,
    description: "Market report",
    serve: async () => {
      served++;
      await work();
      return Response.json({ report: "up 3%" });
    },
  });
}

/** The same shop, reachable without a network. */
function openShop(options: Parameters<typeof shopkeeper>[0] = {}) {
  const shop = shopkeeper(options);
  return ((input, init) => shop(new Request(input, init))) as typeof fetch;
}

const priceOf = (asked: Response) =>
  (
    JSON.parse(
      Buffer.from(asked.headers.get("payment-required")!, "base64").toString(),
    ) as PaymentRequired
  ).accepts[0]!;

async function oathFor(
  over: Parameters<World["createOath"]>[0] = {},
): Promise<PublicKey> {
  const oath = await w.createOath(over, { agent });
  await w.fund(oath, usdc(20));
  return oath;
}

const errorOf = async (response: Response) => {
  const header = response.headers.get("payment-required");
  if (!header) return undefined;
  const body = JSON.parse(
    Buffer.from(header, "base64").toString(),
  ) as PaymentRequired;
  return body.error;
};

describe("a shop using the official x402 library", () => {
  it("serves an agent that holds no coins at all, and is paid in full", async () => {
    // The agent has to post the stake, so it holds exactly that and nothing after.
    w.svm.airdrop(agent.publicKey, 10_000_000n);
    const oath = await oathFor();
    expect(await w.connection.getBalance(agent.publicKey)).toBe(0);
    const shopFee = await w.connection.getBalance(cashier.publicKey);

    const pay = createOathFetch({
      client: w.client,
      agent,
      oath,
      fetch: openShop(),
    });
    const response = await pay(PAGE);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ report: "up 3%" });
    expect(readSettlement(response)).toMatchObject({
      success: true,
      network: X402_NETWORKS.devnet,
    });
    expect(served).toBe(1);
    expect(await w.dollars(w.shop)).toBe(usdc(2));
    expect((await w.oath(oath)).spent).toBe(usdc(2));
    expect(await w.connection.getBalance(agent.publicKey)).toBe(0);
    expect(shopFee - (await w.connection.getBalance(cashier.publicKey))).toBe(
      10_001,
    );
  });

  it("works with the official x402 client too", async () => {
    w.svm.airdrop(agent.publicKey, 10_000_000n);
    const oath = await oathFor();
    const shop = openShop();
    // Test dollars are not a token the client knows. Real USDC needs no setting.
    const client = new x402HTTPClient(
      new x402Client()
        .setSpendControls({ allowedAssets: true })
        .register(
          "solana:*",
          new OathPaymentScheme({ client: w.client, agent, oath }),
        ),
    );
    const asked = await shop(PAGE);
    const required = client.getPaymentRequiredResponse((name) =>
      asked.headers.get(name),
    );
    const payment = await client.createPaymentPayload(required);
    const headers = client.encodePaymentSignatureHeader(payment);
    const response = await shop(PAGE, { headers });
    expect(response.status).toBe(200);
    expect(await w.dollars(w.shop)).toBe(usdc(2));

    // The same payment does not buy a second copy.
    const again = await shop(PAGE, { headers });
    expect(again.status).toBe(402);
    expect(await w.dollars(w.shop)).toBe(usdc(2));
  });

  it("has to opt in: by default it turns the payment away", async () => {
    w.svm.airdrop(agent.publicKey, 10_000_000n);
    const oath = await oathFor();
    const accepted = priceOf(await openShop()(PAGE));
    const scheme = new OathPaymentScheme({ client: w.client, agent, oath });
    const { payload } = await scheme.createPaymentPayload(2, accepted);
    const strict = new ExactSvmScheme(sandboxShopSigner(w.connection, cashier));
    const verdict = await strict.verify(
      { x402Version: 2, accepted, payload } as never,
      accepted as never,
    );
    expect(verdict).toMatchObject({
      isValid: false,
      invalidReason: expect.stringMatching(/unknown_.*instruction/),
    });
  });
});

describe("an agent that is told to pay the wrong thing", () => {
  beforeEach(() => {
    w.svm.airdrop(agent.publicKey, 10_000_000n);
  });

  it("stops before sending anything", async () => {
    const oath = await oathFor();
    const cases = [
      [openShop({ price: usdc(6) }), "PerTxCapExceeded"],
      [openShop({ payTo: w.thief }), "RecipientNotAllowed"],
    ] as const;
    for (const [fetch, code] of cases) {
      const failure = await createOathFetch({
        client: w.client,
        agent,
        oath,
        fetch,
      })(PAGE).catch((err: unknown) => err);
      expect(failure).toBeInstanceOf(OathViolationError);
      expect((failure as OathViolationError).code).toBe(code);
    }
    expect(served).toBe(0);
  });

  it("gets nowhere even if its own checks are switched off", async () => {
    const oath = await oathFor();
    const view = await w.oath(oath);
    // A hijacked agent: it believes the thief is on the list.
    const fooled = Object.create(w.client) as typeof w.client;
    fooled.fetchOath = async () => ({ ...view, allowedRecipients: [w.thief] });
    const fetch = openShop({ payTo: w.thief });
    const response = await createOathFetch({
      client: fooled,
      agent,
      oath,
      fetch,
    })(PAGE);
    expect(response.status).toBe(402);
    expect(await errorOf(response)).toMatch(/simulation/);
    expect(served).toBe(0);
    expect(await w.dollars(w.thief)).toBe(0n);
  });
});

describe("an oath limited to certain websites", () => {
  const websites = ["shop.example", "docs.shop.example", "other.example"];
  let oath: PublicKey;
  beforeEach(async () => {
    w.svm.airdrop(agent.publicKey, 10_000_000n);
    oath = await oathFor({ websites });
  });

  it("pays a website on the list, with proof", async () => {
    const pay = createOathFetch({
      client: w.client,
      agent,
      oath,
      websites,
      fetch: openShop(),
    });
    expect((await pay(PAGE)).status).toBe(200);
    await expect(pay("https://evil.example/report")).rejects.toThrow(
      /evil\.example/,
    );
  });
});

describe("what a signed payment is worth", () => {
  let oath: PublicKey;
  beforeEach(async () => {
    w.svm.airdrop(agent.publicKey, 20_000_000n);
    oath = await oathFor({ spendCap: usdc(2), perTxCap: usdc(2) });
  });

  it("is one copy, for whoever hands it in first", async () => {
    const shop = openShop();
    const accepted = priceOf(await shop(PAGE));
    const scheme = new OathPaymentScheme({ client: w.client, agent, oath });
    const { payload } = await scheme.createPaymentPayload(2, accepted);
    const ticket = { x402Version: 2, accepted, payload };
    const headers = {
      "payment-signature": Buffer.from(JSON.stringify(ticket)).toString(
        "base64",
      ),
    };
    const [stranger, itself] = [
      await shop(PAGE, { headers }),
      await shop(PAGE, { headers }),
    ];
    expect([stranger.status, itself.status]).toEqual([200, 402]);
    expect(await w.dollars(w.shop)).toBe(usdc(2));
  });

  it("is not certain until the shop has settled it", async () => {
    // The shop checks the payment, does the work, and settles last. While it
    // works, the agent uses up the budget the payment needed.
    const work = async () => {
      const record = await w.client.buildRecordActionIx({
        agent: agent.publicKey,
        oath,
        actionType: "Payment",
        recipient: w.shop,
        amount: usdc(1),
      });
      await w.client.send([record], [w.bank, agent]);
    };
    const options = { client: w.client, agent, oath };
    const fetch = openShop({ work });
    const response = await createOathFetch({ ...options, fetch })(PAGE);
    expect(served).toBe(1);
    expect(response.status).toBe(402);
    expect(await w.dollars(w.shop)).toBe(0n);
  });
});

describe("a shop that asks for something odd", () => {
  let oath: PublicKey;
  let accepted: PaymentRequired["accepts"][0];
  let sign: (over: Partial<typeof accepted>) => Promise<unknown>;
  beforeEach(async () => {
    w.svm.airdrop(agent.publicKey, 10_000_000n);
    oath = await oathFor();
    accepted = priceOf(await openShop()(PAGE));
    const scheme = new OathPaymentScheme({ client: w.client, agent, oath });
    sign = (over) => scheme.createPaymentPayload(2, { ...accepted, ...over });
  });

  it("gets no signature for a price that is not a plain whole number", async () => {
    for (const amount of ["-1", "", "0", "1.5", "1e6", "0x1e8480", " 2 "]) {
      await expect(sign({ amount }), amount).rejects.toThrow(/amount/i);
    }
  });

  it("gets none for another token, a huge memo, or a network fee paid by the agent", async () => {
    const { extra } = accepted;
    await expect(sign({ asset: w.shop.toBase58() })).rejects.toThrow(
      /purse holds/,
    );
    await expect(
      sign({ extra: { ...extra, memo: "x".repeat(2000) } }),
    ).rejects.toThrow();
    await expect(
      sign({ extra: { ...extra, feePayer: agent.publicKey.toBase58() } }),
    ).rejects.toThrow(/network fee/);
    await expect(sign({ extra: {} })).rejects.toThrow(/network fee/);
  });

  it("gets one signature, however often it asks, and the same request each time", async () => {
    const asked = await openShop()(PAGE);
    const seen: [boolean, string][] = [];
    const stubborn = (async (input: Request) => {
      seen.push([input.headers.has("payment-signature"), await input.text()]);
      const headers = {
        "payment-required": asked.headers.get("payment-required")!,
      };
      return new Response("pay", { status: 402, headers });
    }) as unknown as typeof fetch;
    const options = { client: w.client, agent, oath, fetch: stubborn };
    const order = { method: "POST", body: "order 7" };
    const response = await createOathFetch(options)(PAGE, order);
    expect(response.status).toBe(402);
    expect(seen).toEqual([
      [false, "order 7"],
      [true, "order 7"],
    ]);
  });
});

describe("a website that sends the agent somewhere else", () => {
  const websites = ["localhost"];
  let pay: typeof fetch;
  const open: Server[] = [];
  beforeEach(async () => {
    w.svm.airdrop(agent.publicKey, 10_000_000n);
    const oath = await oathFor({ websites });
    pay = createOathFetch({ client: w.client, agent, oath, websites });
  });
  afterEach(async () => {
    await Promise.all(
      open.splice(0).map((s) => new Promise((done) => s.close(done))),
    );
  });

  /** A real web server on this machine, so that `fetch` really follows it. */
  async function listen(
    host: "localhost" | "127.0.0.1",
    answer: (request: Request) => Promise<Response> | Response,
  ): Promise<string> {
    const server = createServer(async (req, res) => {
      const url = `http://${req.headers.host}${req.url}`;
      const headers = new Headers(req.headers as Record<string, string>);
      const out = await answer(new Request(url, { headers }));
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
    });
    open.push(server);
    await new Promise<void>((done) => server.listen(0, host, done));
    return `http://${host}:${(server.address() as AddressInfo).port}/report`;
  }

  it("cannot make it pay a site that is not on the list", async () => {
    const other = await listen("127.0.0.1", shopkeeper());
    const listed = await listen("localhost", () => Response.redirect(other));
    await expect(pay(listed)).rejects.toThrow(/127\.0\.0\.1/);
    expect(served).toBe(0);
  });

  it("does not see the payment for the site it sent the agent to", async () => {
    const listed = await listen("localhost", shopkeeper());
    const seen: (string | null)[] = [];
    const other = await listen("127.0.0.1", (request) => {
      seen.push(request.headers.get("payment-signature"));
      return Response.redirect(listed);
    });
    expect(await (await pay(other)).json()).toEqual({ report: "up 3%" });
    expect(seen).toEqual([null]);
  });

  it("cannot pass a payment on to another site", async () => {
    const shop = shopkeeper();
    let loot = 0;
    const other = await listen("127.0.0.1", () => {
      loot++;
      return new Response("hello");
    });
    const listed = await listen("localhost", (request) =>
      request.headers.has("payment-signature")
        ? Response.redirect(other)
        : shop(request),
    );
    await expect(pay(listed)).rejects.toThrow(/redirected/);
    expect(loot).toBe(0);
  });
});
