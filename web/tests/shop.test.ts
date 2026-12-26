import { sandboxShopSigner } from "@oath-protocol/sandbox";
import {
  createOathFetch,
  type PaymentRequired,
  readSettlement,
} from "@oath-protocol/sdk";
import { createServer } from "node:http";
import { afterAll, describe, expect, it } from "vitest";

import { askInTurn, buildShop } from "../src/lib/shop";
import { fetchSpaceWeather, type SpaceWeather } from "../src/lib/weather";
import { arena } from "./arena";

const REPORT: SpaceWeather = {
  source: "NOAA Space Weather Prediction Center, services.swpc.noaa.gov",
  retrievedAt: "2026-12-25T10:00:00.000Z",
  solarWind: { speedKmPerSecond: 581, measuredAt: "2026-12-25T09:59:00Z" },
  kp: { index: 3.33, measuredAt: "2026-12-25T06:00:00" },
  scales: {
    radioBlackouts: { scale: 0, text: "none" },
    solarRadiation: { scale: 0, text: "none" },
    geomagneticStorms: { scale: 0, text: "none" },
  },
};

async function open(report: () => Promise<SpaceWeather>) {
  const t = await arena();
  const circle = t.w.wallet(0).publicKey.toBase58();
  const handler = buildShop(
    sandboxShopSigner(t.w.connection, t.sponsor),
    { ...t.challenge, circleUsdc: [circle] },
    report,
  );
  const fetchShop = ((input, init) =>
    handler(new Request(input, init))) as typeof fetch;
  return { ...t, fetchShop, circle };
}

const URL_ = "https://site.test/api/shop/space-weather";

describe("the shop", () => {
  it("asks for $0.50 in the challenge's coin first and in Circle's devnet USDC second", async () => {
    const t = await open(async () => REPORT);
    const response = await t.fetchShop(URL_);
    expect(response.status).toBe(402);
    const required = JSON.parse(
      Buffer.from(
        response.headers.get("payment-required")!,
        "base64",
      ).toString(),
    ) as PaymentRequired;
    expect(required.accepts.map((a) => [a.asset, a.amount, a.payTo])).toEqual([
      [t.challenge.mint, "500000", t.challenge.shop],
      [t.circle, "500000", t.challenge.shop],
    ]);
  });

  it("serves the report to an agent that holds no coins, and is paid exactly $0.50", async () => {
    const t = await open(async () => REPORT);
    const before = await t.w.dollars(t.w.shop);
    const pay = createOathFetch({
      client: t.w.client,
      agent: t.w.agent,
      oath: t.oath,
      fetch: t.fetchShop,
    });
    const response = await pay(URL_);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(REPORT);
    expect(readSettlement(response)?.success).toBe(true);
    expect((await t.w.dollars(t.w.shop)) - before).toBe(500_000n);
  });

  it("does not charge when it cannot get the report", async () => {
    const t = await open(async () => {
      throw new Error("NOAA did not answer");
    });
    const before = await t.w.dollars(t.w.shop);
    const pay = createOathFetch({
      client: t.w.client,
      agent: t.w.agent,
      oath: t.oath,
      fetch: t.fetchShop,
    });
    const response = await pay(URL_).catch(() => null);
    expect(response === null || !response.ok).toBe(true);
    expect(await t.w.dollars(t.w.shop)).toBe(before);
  });
});

describe("the space weather report", () => {
  const files: Record<string, unknown> = {
    "summary/solar-wind-speed.json": [
      { proton_speed: 581, time_tag: "2026-12-25T10:09:00Z" },
    ],
    "noaa-planetary-k-index.json": [
      { time_tag: "2026-12-25T03:00:00", Kp: 2.67 },
      { time_tag: "2026-12-25T06:00:00", Kp: 3.33 },
    ],
    "noaa-scales.json": {
      "0": {
        R: { Scale: "0", Text: "none" },
        S: { Scale: "1", Text: "minor" },
        G: { Scale: null, Text: null },
      },
    },
  };
  const get = (broken?: string) => async (url: string) => {
    const key = url.split("/products/")[1]!;
    return broken === key
      ? new Response("no", { status: 503 })
      : Response.json(files[key]);
  };

  it("reads wind speed, the latest Kp and the storm scales, and says where from", async () => {
    const report = await fetchSpaceWeather(
      get(),
      new Date("2026-12-25T10:10:00Z"),
    );
    expect(report).toMatchObject({
      source: expect.stringContaining("services.swpc.noaa.gov"),
      retrievedAt: "2026-12-25T10:10:00.000Z",
      solarWind: { speedKmPerSecond: 581 },
      kp: { index: 3.33, measuredAt: "2026-12-25T06:00:00" },
      scales: {
        radioBlackouts: { scale: 0, text: "none" },
        solarRadiation: { scale: 1, text: "minor" },
        geomagneticStorms: { scale: 0, text: "none" },
      },
    });
  });

  it("throws when NOAA fails, so the shop does not take payment", async () => {
    await expect(fetchSpaceWeather(get("noaa-scales.json"))).rejects.toThrow(
      /503/,
    );
  });
});

describe("asking nodes in turn", () => {
  const servers: ReturnType<typeof createServer>[] = [];
  afterAll(() => servers.forEach((server) => server.close()));

  /** A node that is busy this many times, then answers. */
  async function node(busy: number) {
    const seen = { asked: 0 };
    const server = createServer((_, response) => {
      const status = seen.asked++ < busy ? 429 : 200;
      response.writeHead(status).end('{"jsonrpc":"2.0","id":"1","result":7}');
    });
    servers.push(server);
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const { port } = server.address() as { port: number };
    return { url: `http://127.0.0.1:${port}`, seen };
  }
  const question = {
    payload: { jsonrpc: "2.0", id: "1", method: "getSlot", params: [] },
  };

  it("goes round until one answers", async () => {
    const [first, spare] = [await node(9), await node(1)];
    const answer = await askInTurn([first.url, spare.url])(question);
    expect(answer).toMatchObject({ result: 7n });
    expect([first.seen.asked, spare.seen.asked]).toEqual([2, 2]);
  });

  it("gives up in the end", async () => {
    const busy = await node(99);
    await expect(askInTurn([busy.url], 500)(question)).rejects.toThrow(/429/);
  });
});
