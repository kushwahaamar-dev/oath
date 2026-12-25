import { type OathTerms, usdc } from "@oath-protocol/sdk";
import { Keypair, type PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { DAY, HOUR, refuses, World } from "../program/world.js";

const STAKE = 10_000_000;
const evidence = new Uint8Array(32).fill(9);

let w: World;
let root: PublicKey;
let judge: Keypair;
beforeEach(async () => {
  w = await World.start();
  judge = Keypair.generate();
  w.setUpgradeAuthority(w.bank.publicKey);
  await w.client.send(
    [
      await w.client.buildInitializeConfigIx({
        authority: w.bank.publicKey,
        judge: judge.publicKey,
        keeperFeeLamports: 1_000_000n,
        minStakeLamports: 0n,
      }),
    ],
    [w.bank],
  );
  root = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
});

async function delegate(
  over: Partial<OathTerms> = {},
  { parent = root, from = w.agent, to = w.wallet(), oathId = 1n } = {},
) {
  const { ix, oath } = await w.client.buildDelegateOathIx({
    delegator: from.publicKey,
    subAgent: to.publicKey,
    parentOath: parent,
    oathId,
    terms: w.terms({
      spendCap: usdc(8),
      perTxCap: usdc(2),
      expiry: w.now + HOUR,
      allowedActionTypes: ["Payment", "Delegate"],
      ...over,
    }),
  });
  await w.client.send([ix], [from, to]);
  return { oath, agent: to };
}

const settle = async (child: PublicKey) => {
  const link = (await w.client.fetchDelegationLink(child))!;
  await w.client.send([await w.client.buildSettleDelegationIx(link)], [w.bank]);
};
const close = async (oath: PublicKey, user: Keypair) =>
  w.client.send(
    [await w.client.buildCloseOathIx({ oathPda: oath, user: user.publicKey })],
    [user],
  );
const sol = (key: PublicKey) => w.connection.getBalance(key);

describe("a stranger degrades someone's budget", () => {
  it("by settling a sub-oath before the sub-oath below it", async () => {
    const mid = await delegate({ spendCap: usdc(10), expiry: w.now + 2 * HOUR });
    const low = await delegate(
      { spendCap: usdc(8), expiry: w.now + HOUR },
      { parent: mid.oath, from: mid.agent },
    );
    expect((await w.oath(root)).spent).toBe(usdc(10));
    w.advance(2 * HOUR);

    // Nobody spent anything below the root, so all $20 should be free again.
    await settle(mid.oath);
    await settle(low.oath);

    expect((await w.oath(root)).spent).toBe(usdc(8));
    await w.pay(root, usdc(5));
    await w.pay(root, usdc(5));
    await w.pay(root, usdc(2));
    await refuses(w.pay(root, 1n), "SpendCapExceeded");
    expect(await w.dollars(w.shop)).toBe(usdc(12));
  });

  it("while settling bottom-up gives the whole budget back", async () => {
    const mid = await delegate({ spendCap: usdc(10), expiry: w.now + 2 * HOUR });
    const low = await delegate(
      { spendCap: usdc(8), expiry: w.now + HOUR },
      { parent: mid.oath, from: mid.agent },
    );
    w.advance(2 * HOUR);
    await settle(low.oath);
    await settle(mid.oath);
    expect((await w.oath(root)).spent).toBe(0n);
  });
});

describe("a judge's ruling is replayed", () => {
  it("on a new oath that took the address of the one it was signed for", async () => {
    const view = await w.oath(root);
    const ixs = await w.client.buildSlashIxs({
      ...view,
      slasher: w.bank.publicKey,
      amount: BigInt(STAKE),
      evidenceHash: evidence,
      judgeSecretKey: judge.secretKey,
    });
    await w.client.send(ixs, [w.bank]);
    expect((await w.oath(root)).status).toBe("Slashed");

    w.advance(2 * DAY);
    await close(root, w.user);
    const again = await w.createOath({ actionTypes: ["Payment"] });
    expect(again.equals(root)).toBe(true);
    expect((await w.oath(again)).status).toBe("Active");
    const vault = (await w.oath(again)).stakeVault;
    expect(await sol(vault)).toBe(STAKE);

    // The judge was never asked about the second oath. These are the very
    // instructions that were sent the first time.
    const userBefore = await sol(w.user.publicKey);
    await w.client.send(ixs, [w.bank]);
    expect((await w.oath(again)).status).toBe("Slashed");
    expect((await sol(w.user.publicKey)) - userBefore).toBe(STAKE);
  });
});
