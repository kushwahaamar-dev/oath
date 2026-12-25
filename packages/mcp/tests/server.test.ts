import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it } from "vitest";

import { World } from "../../../tests/program/world.js";
import { createOathServer } from "../src/server.js";

let w: World;
beforeEach(async () => {
  w = await World.start();
});

/** The server, spoken to in memory, with the internet replaced by `web`. */
async function connect(
  oath: Awaited<ReturnType<World["createOath"]>>,
  web: typeof fetch,
  websites?: string[],
) {
  const server = createOathServer({
    client: w.client,
    agent: w.agent,
    oath,
    websites,
    fetch: web,
  });
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(near), client.connect(far)]);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [first] = result.content as { text: string }[];
    return { text: first!.text, isError: result.isError === true };
  };
}

const page =
  (body: string, type = "text/plain", status = 200) =>
  () =>
    Promise.resolve(
      new Response(body, { status, headers: { "content-type": type } }),
    );

describe("oath_fetch", () => {
  it("says so, and what was spent, when a site asks for payment and takes none", async () => {
    const oath = await w.fundedOath();
    const call = await connect(
      oath,
      page("pay up", "text/plain", 402) as never,
    );
    const result = await call("oath_fetch", { url: "https://a.example/" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Nothing was spent.");
    expect(result.text).toContain("pay up");
  });

  it("cuts a long page off and says where", async () => {
    const oath = await w.fundedOath();
    const call = await connect(oath, page("x".repeat(25_000)) as never);
    const { text } = await call("oath_fetch", { url: "https://a.example/" });
    expect(text).toContain("[cut off after 20000 characters]");
    expect(text.length).toBeLessThan(20_300);
  });

  it("returns text and JSON, and says what it left out", async () => {
    const oath = await w.fundedOath();
    let type = "application/json";
    const call = await connect(oath, (() => page("{}", type)()) as never);
    expect(
      (await call("oath_fetch", { url: "https://a.example/" })).text,
    ).toContain("\n\n{}");
    type = "image/png";
    const png = await call("oath_fetch", { url: "https://a.example/" });
    expect(png.text).toContain("(image/png, not shown: only text is returned)");
  });

  it("follows redirects, and gives the request a time limit", async () => {
    const oath = await w.fundedOath();
    const seen: { redirect: string; signal: unknown }[] = [];
    const call = await connect(oath, ((input: Request, init?: RequestInit) => {
      seen.push({ redirect: input.redirect, signal: init?.signal });
      return page("ok")();
    }) as never);
    await call("oath_fetch", { url: "https://a.example/" });
    expect(seen[0]!.redirect).toBe("follow");
    expect(seen[0]!.signal).toBeInstanceOf(AbortSignal);
  });

  it("will not fetch anything but http and https", async () => {
    const oath = await w.fundedOath();
    const call = await connect(oath, page("") as never);
    const { text, isError } = await call("oath_fetch", {
      url: "file:///etc/passwd",
    });
    expect(isError).toBe(true);
    expect(text).toBe("Only http and https addresses can be fetched.");
  });
});

describe("oath_status and the website list", () => {
  it("shows the list only when it is the one the oath was made with", async () => {
    const oath = await w.createOath({ websites: ["shop.com", "b.org"] });
    await w.fund(oath, 0n, 0n);
    const status = async (websites?: string[]) =>
      (await (await connect(oath, page("") as never, websites))("oath_status"))
        .text;
    expect(await status(["b.org", "shop.com"])).toContain(
      "Websites it may pay: b.org, shop.com",
    );
    const wrong = await status(["shop.com", "evil.com"]);
    expect(wrong).not.toContain("Websites it may pay: shop.com, evil.com");
    expect(wrong).toContain("is not the list this oath was made with");
    expect(await status()).toContain("set OATH_WEBSITES");
  });

  it("shows an end date a calendar cannot hold without failing", async () => {
    const oath = await w.createOath({ expiry: 8_640_001_798_108_782 });
    const call = await connect(oath, page("") as never);
    const { text, isError } = await call("oath_status");
    expect(isError).toBe(false);
    expect(text).toContain("a date too far away to show");
  });

  it("explains a website that is not on the list when asked to send anyway", async () => {
    const oath = await w.fundedOath({ websites: ["shop.com"] });
    const call = await connect(oath, page("") as never, ["shop.com"]);
    const result = await call("oath_pay", {
      recipient: w.shop.toBase58(),
      amount: 1,
      website: "evil.com",
      send_anyway: true,
    });
    expect(result.isError).toBe(true);
    expect(result.text).toBe(
      "The program itself refused this: evil.com is not one of the websites this oath lists.",
    );
  });
});
