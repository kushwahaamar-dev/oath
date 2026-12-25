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
    const mid = await delegate({
      spendCap: usdc(10),
      expiry: w.now + 2 * HOUR,
    });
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
    const mid = await delegate({
      spendCap: usdc(10),
      expiry: w.now + 2 * HOUR,
    });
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

describe("a sub-agent's stake", () => {
  it("is handed back by a stranger before the judge's day to rule has passed", async () => {
    const sub = await delegate({ expiry: w.now + DAY });
    const link = (await w.client.fetchDelegationLink(sub.oath))!;
    const slashSub = async () =>
      w.client.send(
        await w.client.buildSlashIxs({
          ...(await w.oath(sub.oath)),
          slasher: w.bank.publicKey,
          amount: BigInt(STAKE),
          evidenceHash: evidence,
          judgeSecretKey: judge.secretKey,
        }),
        [w.bank],
      );

    // A root oath keeps its stake for a day after expiry.
    const expire = async () =>
      w.client.send(
        [
          await w.client.buildExpireOathIx({
            ...(await w.oath(root)),
            keeper: w.bank.publicKey,
          }),
        ],
        [w.bank],
      );
    w.advance(DAY);
    await refuses(expire(), "ClaimWindowOpen");

    // A sub-oath that ends with it does not.
    const before = await sol(sub.agent.publicKey);
    await w.client.send(
      [
        await w.client.buildCascadeRevokeDelegatedIx({
          ...link,
          caller: w.bank.publicKey,
        }),
      ],
      [w.bank],
    );
    expect((await sol(sub.agent.publicKey)) - before).toBe(STAKE);
    await refuses(slashSub(), "OathNotActive");
  });
});

describe("receipts of an oath that was closed and made again", () => {
  it("still read as if the new oath had recorded them, and block its own", async () => {
    const record = async (oath: PublicKey, seq: number) => {
      const { ix } = await w.client.buildRecordActionWithReceiptIx({
        agent: w.agent.publicKey,
        oath,
        expectedSeq: seq,
        actionType: "Payment",
        recipient: w.shop,
        amount: usdc(3),
      });
      return w.client.send([ix], [w.agent]);
    };
    await record(root, 1);
    expect((await w.client.fetchActionReceipt(root, 1))?.amount).toBe(usdc(3));

    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(root))],
      [w.user],
    );
    w.advance(DAY);
    await close(root, w.user);
    const again = await w.createOath({
      actionTypes: ["Payment"],
      spendCap: usdc(1),
      perTxCap: usdc(1),
    });
    expect(again.equals(root)).toBe(true);
    expect((await w.oath(again)).actionCount).toBe(0);

    // The new oath has recorded nothing and could never allow $3.
    expect((await w.client.fetchActionReceipt(again, 1))?.amount).toBe(usdc(3));
    const mine = await w.client.buildRecordActionWithReceiptIx({
      agent: w.agent.publicKey,
      oath: again,
      expectedSeq: 1,
      actionType: "Payment",
      recipient: w.shop,
      amount: usdc(1),
    });
    await refuses(w.client.send([mine.ix], [w.agent]), "AlreadyInUse");
  });
});

describe("an agent whose wallet is empty", () => {
  it("cannot be paid back its stake once a fee is taken from a small one", async () => {
    const poor = w.wallet(0);
    const stake = 1_200_000n;
    w.svm.airdrop(poor.publicKey, stake);
    const oath = await w.createOath(
      { stakeAmount: stake },
      { agent: poor, oathId: 5n },
    );
    expect(await sol(poor.publicKey)).toBe(0);

    w.advance(2 * DAY);
    const expire = async () =>
      w.client.send(
        [
          await w.client.buildExpireOathIx({
            ...(await w.oath(oath)),
            keeper: w.bank.publicKey,
          }),
        ],
        [w.bank],
      );
    // 200,000 lamports are left after the fee, too few to open an account.
    await expect(expire()).rejects.toThrow(/InsufficientFundsForRent/);
    expect((await w.oath(oath)).status).toBe("Active");

    // The user can still end it, and nobody else can make that fail.
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.user],
    );
    expect(await sol(poor.publicKey)).toBe(Number(stake));
  });
});

describe("a sub-agent after the user ended the root oath", () => {
  it("still gets receipts for its actions and can still hire others", async () => {
    const types = ["Payment", "Delegate", "ApiCall"] as const;
    const top = await w.createOath({ actionTypes: [...types] }, { oathId: 2n });
    await w.fund(top, usdc(20));
    const first = await delegate(
      { allowedActionTypes: [...types] },
      { parent: top },
    );

    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(top))],
      [w.user],
    );
    // Money stops at once.
    await refuses(
      w.pay(first.oath, usdc(1), { signer: first.agent }),
      "ParentOathInactive",
    );

    // Declared actions and receipts do not.
    const { ix, receipt } = await w.client.buildRecordActionWithReceiptIx({
      agent: first.agent.publicKey,
      oath: first.oath,
      expectedSeq: 1,
      actionType: "ApiCall",
      recipient: w.shop,
      amount: 0n,
    });
    await w.client.send([ix], [first.agent]);
    expect((await w.client.fetchActionReceipt(first.oath, 1))?.pda).toEqual(
      receipt,
    );

    // And it can start a new oath below the ended one, locking a stranger's stake in it.
    const deeper = await delegate(
      {
        spendCap: usdc(1),
        perTxCap: usdc(1),
        allowedActionTypes: ["Payment", "ApiCall"],
      },
      { parent: first.oath, from: first.agent },
    );
    expect((await w.oath(deeper.oath)).status).toBe("Active");
    await refuses(
      w.pay(deeper.oath, usdc(1), { signer: deeper.agent }),
      "ParentOathInactive",
    );
  });
});
