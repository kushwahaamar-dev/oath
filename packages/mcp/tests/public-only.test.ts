import { Keypair } from "@solana/web3.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { chainWallet } from "../src/chain.js";
import { publicOnly } from "../src/public-only.js";

const HOSTS: Record<string, string> = {
  "good.example": "93.184.216.34",
  "good2.example": "8.8.8.8",
  "evil.example": "10.1.2.3",
  "metadata.example": "169.254.169.254",
  "loopback6.example": "::1",
  "mapped.example": "::ffff:127.0.0.1",
};
const lookup = async (host: string) => {
  const address = HOSTS[host];
  if (!address) throw new Error("no such host");
  return [{ address }];
};

const redirect = (to: string) =>
  new Response(null, { status: 302, headers: { location: to } });

/** A pretend internet: what each address answers. */
const web =
  (pages: Record<string, () => Response>): typeof fetch =>
  async (input) => {
    const { url } = new Request(input);
    const make = pages[url];
    if (!make) throw new Error(`reached ${url}`);
    return make();
  };

describe("publicOnly", () => {
  it.each([
    "http://127.0.0.1/",
    "http://localhost/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[::ffff:7f00:1]/",
    "http://[fe80::1]/",
    "http://[64:ff9b::7f00:1]/",
    "http://2130706433/",
    "http://metadata.example/",
    "http://loopback6.example/",
    "http://mapped.example/",
    "http://evil.example/",
  ])("refuses %s", async (url) => {
    const get = publicOnly(web({}), async (host) =>
      host === "localhost" ? [{ address: "127.0.0.1" }] : lookup(host),
    );
    await expect(get(url)).rejects.toThrow(
      /private or local network|Cannot find/,
    );
  });

  it("reaches a public address", async () => {
    const get = publicOnly(
      web({ "http://good.example/": () => new Response("hi") }),
      lookup,
    );
    expect(await (await get("http://good.example/")).text()).toBe("hi");
    await expect(get("http://8.8.8.8/")).rejects.toThrow(
      "reached http://8.8.8.8/",
    );
  });

  it("checks every redirect, and reports where it ended", async () => {
    const pages = {
      "http://good.example/": () => redirect("http://good2.example/a"),
      "http://good2.example/a": () => new Response("end"),
      "http://good.example/trap": () => redirect("http://evil.example/secret"),
      "http://evil.example/secret": () => new Response("SECRET"),
      "http://good.example/loop": () => redirect("/loop"),
    };
    const get = publicOnly(web(pages), lookup);
    const response = await get("http://good.example/");
    expect(await response.text()).toBe("end");
    expect(response.url).toBe("http://good2.example/a");
    await expect(get("http://good.example/trap")).rejects.toThrow(
      /private or local network/,
    );
    await expect(get("http://good.example/loop")).rejects.toThrow(
      /redirected more than 5 times/,
    );
  });

  it("really does stop a request to a local server", async () => {
    let asked = false;
    const server = createServer((_, res) => {
      asked = true;
      res.end("inside");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    try {
      await expect(
        publicOnly(fetch)(`http://127.0.0.1:${port}/`),
      ).rejects.toThrow(/private or local network/);
      expect(asked).toBe(false);
    } finally {
      server.close();
    }
  });
});

describe("the real server's fetch", () => {
  const vars = {
    OATH_ADDRESS: Keypair.generate().publicKey.toBase58(),
    OATH_AGENT_KEY: join(
      mkdtempSync(join(tmpdir(), "oath-key-")),
      "agent.json",
    ),
  };
  writeFileSync(
    vars.OATH_AGENT_KEY,
    JSON.stringify([...Keypair.generate().secretKey]),
  );

  it("is limited to public websites unless the owner says otherwise", async () => {
    await expect(
      chainWallet(vars).fetch("http://127.0.0.1:1/"),
    ).rejects.toThrow(/private or local network/);
    const local = chainWallet({ ...vars, OATH_ALLOW_LOCAL_FETCH: "1" });
    await expect(local.fetch("http://127.0.0.1:1/")).rejects.toThrow(
      /fetch failed/,
    );
  });
});
