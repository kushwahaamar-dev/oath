import { SandboxConnection } from "@oath-protocol/sandbox";
import {
  SendTransactionError,
  type TransactionSignature,
} from "@solana/web3.js";
import { FailedTransactionMetadata } from "litesvm";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import bs58 from "bs58";
import { afterAll, describe, expect, it, vi } from "vitest";

import { handleSponsor } from "../src/lib/sponsor-handler";
import { RateLimit } from "../src/lib/rate-limit";
import { stealScript } from "../src/lib/snippets";
import { arena } from "./arena";

/** A node's behaviour with `skipPreflight`: a failed transaction still gets a signature. */
class Chain extends SandboxConnection {
  override async sendRawTransaction(raw: Buffer | Uint8Array | number[]) {
    try {
      return await super.sendRawTransaction(raw);
    } catch (error) {
      if (!(error instanceof SendTransactionError)) throw error;
      return /Transaction (\S+) resulted/.exec(error.message)![1]!;
    }
  }
  getSignatureStatuses = (async () => ({
    context: { slot: 0 },
    value: [{ confirmationStatus: "confirmed" }],
  })) as never;
  getTransaction = (async (signature: TransactionSignature) => {
    const result = this.result(signature)!;
    const failed = result instanceof FailedTransactionMetadata;
    return {
      meta: {
        err: failed ? "failed" : null,
        logMessages: (failed ? result.meta() : result).logs(),
      },
    };
  }) as never;
}

const shared: { chain?: Chain } = {};
vi.mock("@solana/web3.js", async (original) => ({
  ...(await original<typeof import("@solana/web3.js")>()),
  Connection: function Connection() {
    return shared.chain;
  },
}));

afterAll(() => vi.unstubAllGlobals());

describe("the script on the home page", () => {
  it("runs as it is, signs with the key it prints, and the program refuses the stranger", async () => {
    const t = await arena();
    const chain = new Chain(t.w.svm);
    shared.chain = chain;
    const challenge = {
      ...t.challenge,
      agentSecretKey: bs58.encode(t.w.agent.secretKey),
    };
    const script = stealScript(challenge, "https://site.test");
    expect(script).toContain(challenge.agentSecretKey);
    expect(script).not.toMatch(/"[A-Z_]{6,}"/);

    const deps = {
      sponsor: t.sponsor,
      balance: async () => 1_000_000_000,
      perClient: new RateLimit(100, 60_000),
      everyone: new RateLimit(100, 60_000),
      perDay: new RateLimit(100, 86_400_000),
      agent: t.w.agent.publicKey,
    };
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      expect(url).toMatch(/^https:\/\/site\.test\/api\/sponsor$/);
      return init?.method === "POST"
        ? handleSponsor(new Request(url, init), deps, "script")
        : Response.json({ feePayer: t.sponsor.publicKey.toBase58() });
    });
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation(
      (...args) => void lines.push(args.join(" ")),
    );

    mkdirSync(join(__dirname, "generated"), { recursive: true });
    const file = join(__dirname, "generated", "steal.ts");
    writeFileSync(file, script);
    await import(/* @vite-ignore */ file);

    expect(lines[0]).toBe("Refused.");
    expect(lines.join("\n")).toContain("RecipientNotAllowed");
    expect(await t.w.dollars(t.w.thief)).toBe(0n);
  });
});
