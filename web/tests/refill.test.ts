import { usdc } from "@oath-protocol/sdk";
import { describe, expect, it } from "vitest";

import { refillPurse } from "../src/lib/refill";
import { arena } from "./arena";

/** The challenge with `balance` dollars left in the purse. */
async function drained(balance: bigint) {
  const t = await arena();
  const purse = (await t.w.client.fetchPurse(t.w.user.publicKey, t.oath))!;
  const read = async () =>
    (await t.w.client.fetchPurse(t.w.user.publicKey, t.oath))!.balance;
  return { ...t, purse: { ...purse, balance }, read };
}

describe("refilling the challenge's purse", () => {
  it("leaves a purse alone that has enough", async () => {
    const t = await drained(usdc(5_000));
    const before = await t.read();
    expect(await refillPurse(t.w.connection, t.w.bank, t.w.usd, t.purse)).toBe(
      0n,
    );
    expect(await t.read()).toBe(before);
  });

  it("prints what is missing once the purse is low", async () => {
    const t = await drained(usdc(4_999));
    const before = await t.read();
    expect(await refillPurse(t.w.connection, t.w.bank, t.w.usd, t.purse)).toBe(
      usdc(5_001),
    );
    expect((await t.read()) - before).toBe(usdc(5_001));
  });

  it("does not touch a purse that holds another coin", async () => {
    const t = await drained(0n);
    expect(await refillPurse(t.w.connection, t.w.bank, t.w.shop, t.purse)).toBe(
      0n,
    );
  });

  it("cannot be done with any other key", async () => {
    const t = await drained(0n);
    const before = await t.read();
    await expect(
      refillPurse(t.w.connection, t.sponsor, t.w.usd, t.purse),
    ).rejects.toThrow();
    expect(await t.read()).toBe(before);
  });
});
