import { usdc } from "@oath-protocol/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
} from "@solana/web3.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  chainShop,
  CLI_BIN,
  requireBuilt,
  talk,
  type Talk,
} from "./harness.js";

// These need a local validator with the program loaded, for example:
//   solana-test-validator --reset --bpf-program <program id> packages/sandbox/program/oath.so
// and then OATH_TEST_RPC=http://127.0.0.1:8899 npx vitest run packages/mcp
const rpc = process.env.OATH_TEST_RPC;

describe.skipIf(!rpc)("oath-mcp on a real chain", () => {
  const connection = new Connection(
    rpc ?? "http://127.0.0.1:8899",
    "confirmed",
  );
  const folder = mkdtempSync(join(tmpdir(), "oath-chain-"));
  const served: string[] = [];
  let mcp: Talk;
  let oath: string;
  let mint: PublicKey;
  const shopOwner = Keypair.generate();
  let shopServer: Server;
  let shopUrl: string;

  const fund = async (key: Keypair, sol = 20) => {
    const signature = await connection.requestAirdrop(
      key.publicKey,
      sol * LAMPORTS_PER_SOL,
    );
    await connection.confirmTransaction(signature, "confirmed");
  };
  const dollars = async (owner: PublicKey) =>
    BigInt(
      (
        await connection.getTokenAccountBalance(
          getAssociatedTokenAddressSync(mint, owner, true),
        )
      ).value.amount,
    );

  beforeAll(async () => {
    requireBuilt(CLI_BIN);
    const user = Keypair.generate();
    const cashier = Keypair.generate();
    await Promise.all([fund(user), fund(cashier)]);
    const userFile = join(folder, "user.json");
    writeFileSync(userFile, JSON.stringify(Array.from(user.secretKey)));
    const agentFile = join(folder, "agent.json");

    const made = JSON.parse(
      execFileSync(
        process.execPath,
        [
          CLI_BIN,
          "new",
          "--test-dollars",
          "--pay",
          shopOwner.publicKey.toBase58(),
          "--budget",
          "20",
          "--each",
          "5",
          "--days",
          "1",
          "--agent-key",
          agentFile,
          "--keypair",
          userFile,
          "--url",
          rpc!,
          "--json",
        ],
        { encoding: "utf8" },
      ),
    ) as { oath: string; mint: string };
    oath = made.oath;
    mint = new PublicKey(made.mint);

    ({ server: shopServer, url: shopUrl } = await chainShop({
      rpc: rpc!,
      cashier,
      payTo: shopOwner.publicKey,
      mint,
      price: usdc("2"),
      served,
    }));
    mcp = await talk([], {
      OATH_ADDRESS: oath,
      OATH_AGENT_KEY: agentFile,
      SOLANA_RPC_URL: rpc!,
      // The test shop runs on this machine.
      OATH_ALLOW_LOCAL_FETCH: "1",
    });
  }, 60_000);

  afterAll(async () => {
    await mcp?.close();
    shopServer?.close();
  });

  it("reads the oath from the chain", async () => {
    const { text } = await mcp.call("oath_status");
    expect(text).toContain(`Oath ${oath}`);
    expect(text).toContain("Can spend now: $20.00");
  });

  it("pays a shop that asks for payment, and the shop serves only after being paid", async () => {
    const bought = await mcp.call("oath_fetch", { url: `${shopUrl}/report` });
    expect(bought.isError, bought.text).toBe(false);
    expect(bought.text).toMatch(/Paid \$2\.00\. Transaction: \w{80,90}\./);
    expect(bought.text).toContain('"report":"up 3%"');
    expect(served).toEqual(["/report"]);
    expect(await dollars(shopOwner.publicKey)).toBe(usdc(2));
  });

  it("pays a listed recipient directly, and checks first", async () => {
    const to = shopOwner.publicKey.toBase58();
    expect(
      (await mcp.call("oath_check", { recipient: to, amount: "3" })).text,
    ).toMatch(/^Allowed\. \$15\.00/);
    const paid = await mcp.call("oath_pay", { recipient: to, amount: "3" });
    expect(paid.text).toMatch(/^Paid \$3\.00/);
    expect(await dollars(shopOwner.publicKey)).toBe(usdc(5));
  });

  it("refuses too much or the wrong recipient, in the program too", async () => {
    const to = shopOwner.publicKey.toBase58();
    const over = await mcp.call("oath_pay", { recipient: to, amount: "6" });
    expect(over).toEqual({
      isError: true,
      text: "The oath refused this: $6.00 is more than $5.00 per payment.",
    });
    const forced = await mcp.call("oath_pay", {
      recipient: to,
      amount: "6",
      send_anyway: true,
    });
    expect(forced).toEqual({
      isError: true,
      text: "The program itself refused this: $6.00 is more than $5.00 per payment.",
    });
    expect(await dollars(shopOwner.publicKey)).toBe(usdc(5));
  });

  it("is not fooled by a shop that asks for more than a payment may be", async () => {
    const expensiveServed: string[] = [];
    const cashier = Keypair.generate();
    await fund(cashier, 2);
    const dear = await chainShop({
      rpc: rpc!,
      cashier,
      payTo: shopOwner.publicKey,
      mint,
      price: usdc("6"),
      served: expensiveServed,
    });
    try {
      const result = await mcp.call("oath_fetch", {
        url: `${dear.url}/report`,
      });
      expect(result).toEqual({
        isError: true,
        text: "The oath refused this: $6.00 is more than $5.00 per payment.",
      });
      expect(expensiveServed).toEqual([]);
    } finally {
      dear.server.close();
    }
  });
});
