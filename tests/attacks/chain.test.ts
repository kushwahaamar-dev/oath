import {
  deriveActionReceiptPda,
  deriveDelegationLinkPda,
  deriveVaultPda,
  DomainMerkleTree,
  type OathTerms,
  usdc,
} from "@oath-protocol/sdk";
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
  {
    parent = root,
    from = w.agent,
    to = w.wallet(),
    oathId = 1n,
    proof = [] as Uint8Array[],
  } = {},
) {
  const { ix, oath } = await w.client.buildDelegateOathIx({
    delegator: from.publicKey,
    subAgent: to.publicKey,
    parentOath: parent,
    oathId,
    domainsProof: proof,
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

describe("an approval left on the purse", () => {
  it("is spent by a new oath at the same address without the user approving again", async () => {
    await w.pay(root, usdc(5));
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(root))],
      [w.user],
    );
    w.advance(DAY);
    await close(root, w.user);

    const before = await w.client.fetchPurse(w.user.publicKey, root);
    expect(before?.approved).toBe(usdc(15));
    const again = await w.createOath({
      actionTypes: ["Payment"],
      spendCap: usdc(100),
      perTxCap: usdc(15),
    });
    expect(again.equals(root)).toBe(true);
    await w.pay(again, usdc(15));
    expect(await w.dollars(w.shop)).toBe(usdc(20));
  });
});

describe("what strangers can do before an account exists", () => {
  it("does not stop an oath, a sub-oath, a receipt or a purse from being made", async () => {
    const sub = w.wallet();
    const addresses = (oath: PublicKey) => [
      oath,
      deriveVaultPda(oath)[0],
      deriveDelegationLinkPda(oath)[0],
      deriveActionReceiptPda(oath, 1)[0],
    ];
    const next = w.oathAddress(w.user.publicKey, w.agent.publicKey, 9n);
    const child = w.oathAddress(w.agent.publicKey, sub.publicKey, 9n);
    for (const a of [...addresses(next), ...addresses(child)]) {
      w.svm.airdrop(a, 1n);
    }
    const created = await w.createOath(
      { actionTypes: ["Payment", "Delegate", "ApiCall"] },
      { oathId: 9n },
    );
    await w.fund(created, usdc(5));
    const mine = await delegate(
      { allowedActionTypes: ["Payment", "ApiCall"] },
      { parent: created, to: sub, oathId: 9n },
    );
    expect(mine.oath.equals(child)).toBe(true);
    const { ix } = await w.client.buildRecordActionWithReceiptIx({
      agent: w.agent.publicKey,
      oath: created,
      expectedSeq: 1,
      actionType: "ApiCall",
      recipient: w.shop,
      amount: 0n,
    });
    await w.client.send([ix], [w.agent]);
    await w.pay(created, usdc(1));
  });
});

describe("numbers at their limits", () => {
  it("cannot be pushed past what a u64 holds", async () => {
    const max = 2n ** 64n - 1n;
    const big = await w.createOath(
      { spendCap: max, perTxCap: max, actionTypes: ["Payment", "DataRead"] },
      { oathId: 3n },
    );
    const record = async (amount: bigint) =>
      w.client.send(
        [
          await w.client.buildRecordActionIx({
            agent: w.agent.publicKey,
            oath: big,
            actionType: "DataRead",
            recipient: w.shop,
            amount,
          }),
        ],
        [w.agent],
      );
    await record(max - 1n);
    await record(1n);
    await refuses(record(1n), "MathOverflow");
    await refuses(record(max), "MathOverflow");
    expect((await w.oath(big)).spent).toBe(max);
  });

  it("cannot hand a sub-oath more than is left, however large the ask", async () => {
    await refuses(
      delegate({ spendCap: 2n ** 64n - 1n, perTxCap: 2n ** 64n - 1n }),
      "DelegationScopeExceeded",
    );
    await delegate({ spendCap: usdc(20), perTxCap: usdc(2) });
    await refuses(
      delegate({ spendCap: 1n, perTxCap: 1n }, { oathId: 2n }),
      "DelegationScopeExceeded",
    );
  });
});

describe("oaths above themselves and budgets claimed twice", () => {
  it("an agent cannot hire itself into its own address", async () => {
    const me = w.wallet();
    const self = await w.createOath(
      { actionTypes: ["Payment", "Delegate"] },
      { user: me, agent: me, oathId: 4n },
    );
    const { ix } = await w.client.buildDelegateOathIx({
      delegator: me.publicKey,
      subAgent: me.publicKey,
      parentOath: self,
      oathId: 4n,
      terms: w.terms({
        allowedActionTypes: ["Payment"],
        spendCap: usdc(1),
        perTxCap: usdc(1),
      }),
    });
    await refuses(w.client.send([ix], [me]), "AlreadyInUse");
    // With another id it is just an ordinary sub-oath of itself.
    const { ix: ok, oath } = await w.client.buildDelegateOathIx({
      delegator: me.publicKey,
      subAgent: me.publicKey,
      parentOath: self,
      oathId: 5n,
      terms: w.terms({
        allowedActionTypes: ["Payment"],
        spendCap: usdc(1),
        perTxCap: usdc(1),
      }),
    });
    await w.client.send([ok], [me]);
    expect((await w.client.fetchChain(oath)).length).toBe(1);
  });

  it("two sub-oaths asking for the same last dollars in one transaction", async () => {
    const [a, b] = [w.wallet(), w.wallet()];
    const ask = async (to: Keypair, id: bigint) =>
      (
        await w.client.buildDelegateOathIx({
          delegator: w.agent.publicKey,
          subAgent: to.publicKey,
          parentOath: root,
          oathId: id,
          terms: w.terms({
            spendCap: usdc(12),
            perTxCap: usdc(2),
            expiry: w.now + HOUR,
            allowedActionTypes: ["Payment"],
          }),
        })
      ).ix;
    await refuses(
      w.client.send([await ask(a, 1n), await ask(b, 2n)], [w.agent, a, b]),
      "DelegationScopeExceeded",
    );
    expect((await w.oath(root)).spent).toBe(0n);
  });

  it("a sub-oath may last exactly as long as its parent and not a second more", async () => {
    const root2 = await w.createOath(
      { actionTypes: ["Payment", "Delegate"] },
      { oathId: 6n },
    );
    const exp = (await w.oath(root2)).expiry;
    await delegate(
      { expiry: exp, spendCap: usdc(1), perTxCap: usdc(1) },
      { parent: root2 },
    );
    await refuses(
      delegate(
        { expiry: exp + 1, spendCap: usdc(1), perTxCap: usdc(1) },
        { parent: root2, oathId: 2n },
      ),
      "DelegationScopeExceeded",
    );
    w.setTime(exp - 1);
    await delegate(
      { expiry: exp, spendCap: usdc(1), perTxCap: usdc(1) },
      { parent: root2, oathId: 3n },
    );
    w.setTime(exp);
    await refuses(
      delegate(
        { expiry: exp + 1, spendCap: usdc(1), perTxCap: usdc(1) },
        { parent: root2, oathId: 4n },
      ),
      "OathExpired",
    );
  });
});

describe("website lists below a parent", () => {
  it.each([5, 6])(
    "with %i sites: every subset is accepted only if it is one branch, and pays only its own sites",
    async (n) => {
      const sites = ["a", "b", "c", "d", "e", "f"]
        .slice(0, n)
        .map((s) => `${s}.com`);
      const tree = new DomainMerkleTree(sites);
      const parent = await w.createOath(
        { websites: sites, actionTypes: ["Payment", "Delegate"] },
        { oathId: 20n },
      );
      await w.fund(parent, usdc(20));
      let accepted = 0;
      for (let mask = 1; mask < 1 << n; mask++) {
        const subset = sites.filter((_, i) => mask & (1 << i));
        const small = new DomainMerkleTree(subset);
        let proof: Uint8Array[] = [];
        let branch = true;
        try {
          proof = tree.narrow(subset).proof;
        } catch {
          branch = false;
        }
        const helper = w.wallet();
        const make = delegate(
          {
            allowedDomainsHash: small.root(),
            spendCap: usdc("0.25"),
            perTxCap: usdc("0.25"),
          },
          { parent, to: helper, oathId: BigInt(mask), proof },
        );
        // A set that is not one branch has no proof, so the empty proof is all it can offer.
        if (!branch) {
          await refuses(make, "DelegationScopeExceeded");
          continue;
        }
        const sub = await make;
        accepted++;
        for (const site of sites) {
          const pay = w.pay(sub.oath, usdc("0.01"), {
            signer: helper,
            domain: site,
            merkleProof: subset.includes(site) ? small.getProof(site) : [],
          });
          if (subset.includes(site)) await pay;
          else await refuses(pay, "InvalidDomainProof");
        }
      }
      expect(accepted).toBeGreaterThan(n);
    },
    120_000,
  );
});
