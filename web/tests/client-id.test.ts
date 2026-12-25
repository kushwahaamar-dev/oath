import { createServer } from "node:http";

import { afterAll, describe, expect, it } from "vitest";

import { rpcFetch } from "../src/lib/rpc-fetch";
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

describe("rpcFetch", () => {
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
    await expect(rpcFetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(8000);
  }, 10_000);
});
