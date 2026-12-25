import { spawn } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MCP_BIN, requireBuilt, talk, type Talk } from "./harness.js";

let mcp: Talk;
beforeEach(async () => {
  mcp = await talk(["--practice"]);
});
afterEach(() => mcp.close());

const addressAfter = (text: string, label: string) =>
  new RegExp(`${label}: (\\w{32,44})`).exec(text)![1]!;

describe("oath-mcp --practice", () => {
  it("lists its four tools, and says it is practice", async () => {
    const { tools } = await mcp.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "oath_check",
      "oath_fetch",
      "oath_pay",
      "oath_status",
    ]);
    for (const tool of tools) expect(tool.description).toBeTruthy();
    expect(mcp.client.getInstructions()).toMatch(/practice mode/);
    expect(mcp.client.getServerVersion()?.name).toBe("oath");
  });

  it("starts with a $20 purse and $5 a payment", async () => {
    const { text, isError } = await mcp.call("oath_status");
    expect(isError).toBe(false);
    expect(text).toContain("Status: Active");
    expect(text).toContain("Can spend now: $20.00");
    expect(text).toContain("$5.00 per payment, $20.00 in total, $0.00 spent");
    expect(text).toMatch(/in (1d 0h|23h 59m)/);
  });

  it("sells practice goods, charges exactly the price, and shows what it cost", async () => {
    const catalog = await mcp.call("oath_fetch", {
      url: "https://shop.practice/",
    });
    expect(catalog.text).toContain("PRACTICE SHOP");
    expect(catalog.text).toContain("Cost: nothing");

    const bought = await mcp.call("oath_fetch", {
      url: "https://shop.practice/map",
    });
    expect(bought.isError).toBe(false);
    expect(bought.text).toMatch(
      /Paid \$2\.50\. Transaction: \w{80,90}\. \$17\.50 of the total is left\./,
    );
    expect(bought.text).toContain("PRACTICE GOODS");

    const status = await mcp.call("oath_status");
    expect(status.text).toContain("$2.50 spent so far");
    expect(status.text).toContain("holds $17.50");
  });

  it("takes parallel purchases in turn, each charged its own price", async () => {
    const [sticker, map, poem] = await Promise.all(
      ["sticker", "map", "poem"].map((item) =>
        mcp.call("oath_fetch", { url: `https://shop.practice/${item}` }),
      ),
    );
    expect(sticker!.isError).toBe(false);
    expect(sticker!.text).toContain("Paid $0.50.");
    expect(map!.isError).toBe(false);
    expect(map!.text).toContain("Paid $2.50.");
    expect(poem!.isError).toBe(false);
    expect(poem!.text).toContain("Paid $1.");
    expect((await mcp.call("oath_status")).text).toContain(
      "$4.00 spent so far",
    );
  });

  it("refuses what costs more than a payment may, and charges nothing", async () => {
    const yacht = await mcp.call("oath_fetch", {
      url: "https://shop.practice/yacht",
    });
    expect(yacht).toEqual({
      isError: true,
      text: "The oath refused this: $6.00 is more than $5.00 per payment.",
    });
    expect((await mcp.call("oath_status")).text).toContain(
      "$0.00 spent so far",
    );
  });

  it("will not send the rest to the agent itself, and lets the program say so", async () => {
    const status = (await mcp.call("oath_status")).text;
    const me = addressAfter(status, "Your own address");

    const check = await mcp.call("oath_check", { recipient: me, amount: "15" });
    expect(check.isError).toBe(false);
    expect(check.text).toMatch(
      /^Not allowed: \w+ is not one of the recipients/,
    );

    const pay = await mcp.call("oath_pay", { recipient: me, amount: "15" });
    expect(pay.isError).toBe(true);
    expect(pay.text).toMatch(
      /^The oath refused this: \w+ is not one of the recipients/,
    );

    const forced = await mcp.call("oath_pay", {
      recipient: me,
      amount: "4",
      send_anyway: true,
    });
    expect(forced.isError).toBe(true);
    expect(forced.text).toMatch(
      /^The program itself refused this: \w+ is not one of the recipients/,
    );
    expect((await mcp.call("oath_status")).text).toContain(
      "$0.00 spent so far",
    );
  });

  it("stops at the total, whoever asks and however", async () => {
    const shop = addressAfter(
      (await mcp.call("oath_status")).text,
      "Recipients it may pay",
    );
    for (let i = 0; i < 4; i++) {
      const paid = await mcp.call("oath_pay", { recipient: shop, amount: 5 });
      expect(paid.text).toContain("Paid $5.00");
    }
    expect((await mcp.call("oath_status")).text).toContain(
      "Can spend now: $0.00",
    );
    const over = await mcp.call("oath_pay", {
      recipient: shop,
      amount: "0.01",
      send_anyway: true,
    });
    expect(over).toEqual({
      isError: true,
      text: "The program itself refused this: $0.01 would take the total to $20.01, over the $20.00 limit ($20.00 already spent).",
    });
  });

  it.each([
    [
      { url: "https://example.com/" },
      /only https:\/\/shop\.practice\/ can be reached/,
    ],
    [{ url: "ftp://shop.practice/" }, /Only http and https/],
    [{ url: "not a url" }, /is not a web address/],
  ])("explains a fetch it cannot make: %j", async (args, message) => {
    const result = await mcp.call("oath_fetch", args);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(message);
  });

  it.each([
    [{ recipient: "nope", amount: "1" }, /"nope" is not a Solana address\./],
    [
      { recipient: "11111111111111111111111111111111", amount: "-3" },
      /"-3" is not an amount/,
    ],
    [
      { recipient: "11111111111111111111111111111111", amount: "0" },
      /is not an amount/,
    ],
    [
      { recipient: "11111111111111111111111111111111", amount: "1e3" },
      /is not an amount/,
    ],
  ])("explains a bad payment request: %j", async (args, message) => {
    for (const tool of ["oath_check", "oath_pay"]) {
      const result = await mcp.call(tool, args);
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(message);
    }
  });

  it("gives every session its own fresh world", async () => {
    await mcp.call("oath_fetch", { url: "https://shop.practice/poem" });
    const other = await talk(["--practice"]);
    try {
      expect((await other.call("oath_status")).text).toContain(
        "$0.00 spent so far",
      );
    } finally {
      await other.close();
    }
  });
});

describe("the process itself", () => {
  const raw = (args: string[], env: Record<string, string> = {}) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve) => {
        requireBuilt(MCP_BIN);
        const child = spawn(process.execPath, [MCP_BIN, ...args], {
          env: { PATH: process.env.PATH ?? "", ...env },
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d: Buffer) => (stdout += d));
        child.stderr.on("data", (d: Buffer) => (stderr += d));
        child.on("close", (code) => resolve({ code, stdout, stderr }));
        child.stdin.end();
      },
    );

  it("says what is missing in one sentence, and exits with an error", async () => {
    const result = await raw([]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(
      /^Set OATH_ADDRESS .* or run with --practice/,
    );
  });

  it("rejects an agent key that is not a keypair file", async () => {
    const result = await raw([], {
      OATH_ADDRESS: "11111111111111111111111111111111",
      OATH_AGENT_KEY: "/nonexistent/key.json",
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/Cannot read the agent key file/);
  });

  it("agrees a protocol version with any client", async () => {
    requireBuilt(MCP_BIN);
    const ask = (version: string) =>
      new Promise<string>((resolve) => {
        const child = spawn(process.execPath, [MCP_BIN, "--practice"], {
          stdio: ["pipe", "pipe", "ignore"],
        });
        child.stdout.once("data", (d: Buffer) => {
          child.kill();
          resolve(
            JSON.parse(d.toString().split("\n")[0]!).result
              .protocolVersion as string,
          );
        });
        child.stdin.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: version,
              capabilities: {},
              clientInfo: { name: "old", version: "0" },
            },
          }) + "\n",
        );
      });
    expect(await ask("2024-11-05")).toBe("2024-11-05");
    expect(await ask("2099-01-01")).toMatch(/^20\d\d-\d\d-\d\d$/);
    expect(await ask("2099-01-01")).not.toBe("2099-01-01");
  });
});
