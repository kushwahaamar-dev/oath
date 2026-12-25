import { derivePurse, usdc } from "@oath-protocol/sdk";
import {
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { type PublicKey, SystemProgram } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { World } from "../../../tests/program/world.js";

let w: World;
let oath: PublicKey;
beforeEach(async () => {
  w = await World.start();
  oath = await w.createOath();
});

const programs = (ixs: { programId: PublicKey }[]) =>
  ixs.map((i) =>
    i.programId.equals(SystemProgram.programId)
      ? "system"
      : i.programId.equals(TOKEN_PROGRAM_ID)
        ? "token"
        : "other",
  );

const fundIxs = (amount: bigint, approve?: bigint) =>
  w.client.buildFundPurseIxs({
    user: w.user.publicKey,
    oath,
    mint: w.usd,
    amount,
    approve,
  });

describe("buildFundPurseIxs", () => {
  it("opens the purse the first time: pay for it, size it, make it a token account, fill it, approve", async () => {
    const ixs = await fundIxs(usdc(20));
    expect(programs(ixs)).toEqual([
      "system",
      "system",
      "token",
      "token",
      "token",
    ]);
    await w.client.send(ixs, [w.user]);
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toMatchObject({
      balance: usdc(20),
      approved: usdc(20),
    });
  });

  it("adds to an open purse with two token instructions, and approves the new total", async () => {
    await w.fund(oath, usdc(20));
    const ixs = await fundIxs(usdc(5));
    expect(programs(ixs)).toEqual(["token", "token"]);
    await w.client.send(ixs, [w.user]);
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toMatchObject({
      balance: usdc(25),
      approved: usdc(25),
    });
  });

  it("can approve less than it holds, or change only the approval", async () => {
    await w.fund(oath, usdc(20), usdc(6));
    expect((await w.client.fetchPurse(w.user.publicKey, oath))?.approved).toBe(
      usdc(6),
    );
    const ixs = await fundIxs(0n, usdc(9));
    expect(programs(ixs)).toEqual(["token"]);
    await w.client.send(ixs, [w.user]);
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toMatchObject({
      balance: usdc(20),
      approved: usdc(9),
    });
  });

  it("never moves money out of the user's own wallet beyond what was asked", async () => {
    await w.fund(oath, usdc(7));
    expect(await w.dollars(w.user.publicKey)).toBe(usdc(93));
  });

  it("still opens the purse after a stranger sent coins to its address", async () => {
    const purse = derivePurse(w.user.publicKey, oath);
    w.svm.airdrop(purse, 1_000_000n);
    await w.fund(oath, usdc(3));
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toMatchObject({
      balance: usdc(3),
    });
  });

  it("asks only for the rent the address does not already hold", async () => {
    const purse = derivePurse(w.user.publicKey, oath);
    const rent = await w.connection.getMinimumBalanceForRentExemption(165);
    const [transfer] = await fundIxs(usdc(1));
    expect(transfer!.data.readUInt32LE(4)).toBe(rent);
    w.svm.airdrop(purse, 1_000_000n);
    const [reduced] = await fundIxs(usdc(1));
    expect(reduced!.data.readUInt32LE(4)).toBe(rent - 1_000_000);
  });
});

describe("buildClosePurseIxs", () => {
  it("has nothing to do when there is no purse", async () => {
    expect(
      await w.client.buildClosePurseIxs({ user: w.user.publicKey, oath }),
    ).toEqual([]);
  });

  it("takes everything back and closes the purse, using only token instructions", async () => {
    await w.fund(oath, usdc(20));
    await w.pay(oath, usdc(5));
    const ixs = await w.client.buildClosePurseIxs({
      user: w.user.publicKey,
      oath,
    });
    expect(programs(ixs)).toEqual(["token", "token"]);
    const before = await w.connection.getBalance(w.user.publicKey);
    await w.client.send(ixs, [w.user]);
    expect(await w.dollars(w.user.publicKey)).toBe(usdc(95));
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toBeNull();
    expect(await w.connection.getBalance(w.user.publicKey)).toBeGreaterThan(
      before,
    );
  });

  it("closes an empty purse without a transfer", async () => {
    await w.fund(oath, usdc(5));
    await w.pay(oath, usdc(5));
    const ixs = await w.client.buildClosePurseIxs({
      user: w.user.publicKey,
      oath,
    });
    expect(ixs).toHaveLength(1);
    await w.client.send(ixs, [w.user]);
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toBeNull();
  });

  it("works after the oath has been revoked, and with the program out of the way", async () => {
    await w.fund(oath, usdc(20));
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.user],
    );
    const ixs = await w.client.buildClosePurseIxs({
      user: w.user.publicKey,
      oath,
    });
    expect(ixs.every((i) => i.programId.equals(TOKEN_PROGRAM_ID))).toBe(true);
    await w.client.send(ixs, [w.user]);
    expect(await w.dollars(w.user.publicKey)).toBe(usdc(100));
  });

  it("can be opened again at the same address afterwards", async () => {
    await w.fund(oath, usdc(5));
    await w.client.send(
      await w.client.buildClosePurseIxs({ user: w.user.publicKey, oath }),
      [w.user],
    );
    await w.fund(oath, usdc(8));
    expect((await w.client.fetchPurse(w.user.publicKey, oath))?.balance).toBe(
      usdc(8),
    );
    expect(getAssociatedTokenAddressSync(w.usd, w.user.publicKey)).toBeTruthy();
  });
});
