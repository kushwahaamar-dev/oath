import { createServer } from "node:http";

import { afterAll, describe, expect, it } from "vitest";

import { withSpare } from "../src/lib/rpc-fetch";
import { clientId } from "../src/lib/sponsor-server";

const asking = (headers: Record<string, string>) =>
  new Request("http://site.test/", { headers });

describe("clientId", () => {
  it("ignores the entries a caller put at the front of x-forwarded-for", () => {
    const first = clientId(asking({ "x-forwarded-for": "9.9.9.1, 5.5.5.5" }));
    const second = clientId(asking({ "x-forwarded-for": "9.9.9.2, 5.5.5.5" }));
    expect(first).toBe("5.5.5.5");
    expect(second).toBe(first);
  });

  it("prefers x-real-ip, and shares one bucket when there is nothing to trust", () => {
    expect(
      clientId(
        asking({ "x-real-ip": "7.7.7.7", "x-forwarded-for": "1.1.1.1" }),
      ),
    ).toBe("7.7.7.7");
    expect(clientId(asking({}))).toBe("shared");
  });
});

describe("asking a node", () => {
  const server = createServer(() => {
    // Never answers, like a stopped validator that keeps its port open.
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it("gives up on a node that never answers", async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const { port } = server.address() as { port: number };
    const started = Date.now();
    await expect(
      withSpare(undefined)(`http://127.0.0.1:${port}/`),
    ).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(8000);
  }, 10_000);

  it("asks the spare when the first node is busy, and only then", async () => {
    const asked: string[] = [];
    const node = async (name: string, status: number) => {
      const server = createServer((_, response) => {
        asked.push(name);
        response.writeHead(status).end(name);
      });
      await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
      const { port } = server.address() as { port: number };
      return { server, url: `http://127.0.0.1:${port}/` };
    };
    const busy = await node("busy", 429);
    const good = await node("good", 200);
    const spare = await node("spare", 200);
    const ask = withSpare(spare.url);
    try {
      expect(await (await ask(busy.url)).text()).toBe("spare");
      expect(await (await ask("http://127.0.0.1:1/")).text()).toBe("spare");
      expect(await (await ask(good.url)).text()).toBe("good");
      expect(asked).toEqual(["busy", "spare", "spare", "good"]);
    } finally {
      for (const { server } of [busy, good, spare]) server.close();
    }
  });
});
