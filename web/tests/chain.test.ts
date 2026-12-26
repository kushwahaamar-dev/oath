import { PublicKey, SystemProgram } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** What the host keeps between servers. It keeps text, as the real one does. */
const store = new Map<string, string>();
vi.mock("next/cache", () => ({
  unstable_cache: (read: () => Promise<unknown>, key: string[]) => async () => {
    const kept = store.get(key.join());
    if (kept) return JSON.parse(kept);
    const value = await read();
    store.set(key.join(), JSON.stringify(value));
    return value;
  },
}));

/** Enough of a finished transaction for the page to read. */
const landed = (signature: string) =>
  ({
    blockTime: 1_800_000_000,
    transaction: {
      signatures: [signature],
      message: {
        compiledInstructions: [],
        getAccountKeys: () => ({ get: () => SystemProgram.programId }),
      },
    },
    meta: { err: null, logMessages: [], loadedAddresses: null },
  }) as never;

/** A server that has just started, in front of a chain that holds these transactions. */
async function server(...signatures: string[]) {
  vi.resetModules();
  const { connection, readPayments } = await import("../src/lib/chain");
  const list = vi.spyOn(connection, "getSignaturesForAddress");
  const holds = (...all: string[]) =>
    list.mockResolvedValue(all.map((signature) => ({ signature })) as never);
  holds(...signatures);
  const chain = vi
    .spyOn(connection, "getTransaction")
    .mockImplementation(async (signature) => landed(signature));
  const oath = PublicKey.unique().toBase58();
  return {
    holds,
    chain,
    /** Reads the oath's transactions. Says how many it knows and which it asked the chain for. */
    async read() {
      chain.mockClear();
      vi.advanceTimersByTime(60_000);
      const { read } = await readPayments(oath);
      return { known: read, asked: chain.mock.calls.map(([s]) => s) };
    },
  };
}

describe("reading an oath's transactions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    store.clear();
    return () => vi.useRealTimers();
  });

  it("asks the chain for each one once", async () => {
    const s = await server("b", "a");
    expect(await s.read()).toEqual({ known: 2, asked: ["b", "a"] });
    s.holds("c", "b", "a");
    expect(await s.read()).toEqual({ known: 3, asked: ["c"] });
  });

  it("knows what earlier servers read", async () => {
    await (await server("b", "a")).read();
    const next = await server("c", "b", "a");
    expect(await next.read()).toEqual({ known: 3, asked: ["c"] });
  });

  it("takes a long list a few at a time, newest first", async () => {
    const all = Array.from({ length: 12 }, (_, i) => `tx-${i}`);
    const s = await server(...all);
    expect(await s.read()).toEqual({ known: 5, asked: all.slice(0, 5) });
    expect(await s.read()).toEqual({ known: 10, asked: all.slice(5, 10) });
    expect(await s.read()).toEqual({ known: 12, asked: all.slice(10) });
    expect(await s.read()).toEqual({ known: 12, asked: [] });
  });

  it("lives with a few it could not get, and asks again", async () => {
    const s = await server("b", "a");
    s.chain.mockRejectedValueOnce(new Error("429"));
    expect(await s.read()).toEqual({ known: 1, asked: ["b", "a"] });
    expect(await s.read()).toEqual({ known: 2, asked: ["b"] });
  });

  it("is an outage when it could not get any", async () => {
    const s = await server("a");
    s.chain.mockRejectedValueOnce(new Error("429"));
    await expect(s.read()).rejects.toThrow("429");
  });
});
