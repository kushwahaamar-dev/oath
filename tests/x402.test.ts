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
import { beforeEach, describe, expect, it } from "vitest";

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

/** A shop run by the official x402 library, reachable without a network. */
function openShop({ price = usdc(2), payTo = w.shop } = {}) {
  const shop = createShop({
    signer: sandboxShopSigner(w.connection, cashier),
    network: X402_NETWORKS.devnet,
    payTo,
    mint: w.usd,
    price,
    description: "Market report",
    serve: () => {
      served++;
      return Response.json({ report: "up 3%" });
    },
  });
  return ((input, init) => shop(new Request(input, init))) as typeof fetch;
}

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
    const asked = await openShop()(PAGE);
    const required = JSON.parse(
      Buffer.from(asked.headers.get("payment-required")!, "base64").toString(),
    ) as PaymentRequired;
    const accepted = required.accepts[0]!;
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

  it("checks the website that asks for money, after any redirect", async () => {
    const shop = openShop();
    const redirecting = (async (input: Request) => {
      const response = await shop(input);
      Object.defineProperty(response, "url", {
        value: "https://evil.example/report",
      });
      return response;
    }) as unknown as typeof fetch;
    const pay = createOathFetch({
      client: w.client,
      agent,
      oath,
      websites,
      fetch: redirecting,
    });
    await expect(pay(PAGE)).rejects.toThrow(/evil\.example/);
    expect(served).toBe(0);
  });
});
