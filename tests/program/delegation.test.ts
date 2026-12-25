import { DomainMerkleTree, type OathTerms, usdc } from "@oath-protocol/sdk";
import { Keypair, type PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { DAY, HOUR, refuses, World } from "./world.js";

let w: World;
let root: PublicKey;
let helper: Keypair;
beforeEach(async () => {
  w = await World.start();
  root = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
  helper = w.wallet();
});

/** $8 in all, $2 a payment, for an hour, and free to hire further helpers. */
async function delegate(
  over: Partial<OathTerms> = {},
  {
    parent = root,
    from = w.agent,
    to = helper,
    oathId = 1n,
    proof = [] as Uint8Array[],
  } = {},
): Promise<PublicKey> {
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
    domainsProof: proof,
  });
  await w.client.send([ix], [from, to]);
  return oath;
}

const settle = async (child: PublicKey) => {
  const link = (await w.client.fetchDelegationLink(child))!;
  await w.client.send([await w.client.buildSettleDelegationIx(link)], [w.bank]);
};
const revoke = async (oath: PublicKey, by: Keypair) =>
  w.client.send([await w.client.buildRevokeOathIx(await w.oath(oath))], [by]);

describe("a sub-agent", () => {
  it("pays from the user's purse, inside its own smaller limits", async () => {
    const child = await delegate();
    expect((await w.oath(root)).spent).toBe(usdc(8));
    await w.pay(child, usdc(2), { signer: helper });
    expect(await w.dollars(w.shop)).toBe(usdc(2));
    expect((await w.oath(child)).spent).toBe(usdc(2));
    await refuses(
      w.pay(child, usdc(3), { signer: helper }),
      "PerTxCapExceeded",
    );
  });

  it("three levels down still pays from the same purse", async () => {
    const people = [w.agent, helper, w.wallet(), w.wallet(), w.wallet()];
    let oath = root;
    for (let depth = 1; depth <= 3; depth++) {
      oath = await delegate(
        { spendCap: usdc(8 - depth) },
        { parent: oath, from: people[depth - 1], to: people[depth] },
      );
    }
    await w.pay(oath, usdc(2), { signer: people[3] });
    expect(await w.dollars(w.shop)).toBe(usdc(2));
    await refuses(
      delegate(
        { spendCap: usdc(1), perTxCap: usdc(1) },
        { parent: oath, from: people[3], to: people[4] },
      ),
      "DelegationDepthExceeded",
    );
  });

  it("can only be hired if the person above agreed to it", async () => {
    const alone = await w.createOath({}, { oathId: 2n });
    const justPay = { allowedActionTypes: ["Payment" as const] };
    await refuses(
      delegate(justPay, { parent: alone }),
      "UnauthorizedActionType",
    );

    // The same goes for the helper: it can only hire if it was told it may.
    const child = await delegate(justPay);
    const next = { parent: child, from: helper, to: w.wallet() };
    await refuses(delegate(justPay, next), "UnauthorizedActionType");
  });

  it("cannot be given more than its parent has, in any way", async () => {
    const wider: Partial<OathTerms>[] = [
      { spendCap: usdc(20) + 1n },
      { perTxCap: usdc(5) + 1n },
      { expiry: w.now + DAY + 1 },
      { allowedRecipients: [w.shop, w.thief] },
      { allowedActionTypes: ["Payment", "ApiCall"] },
    ];
    for (const over of wider)
      await refuses(delegate(over), "DelegationScopeExceeded");
    await delegate({
      spendCap: usdc(20),
      perTxCap: usdc(5),
      expiry: w.now + DAY,
    });
  });

  it("cannot be handed budget that was already handed out", async () => {
    await delegate({ spendCap: usdc(15) });
    await refuses(
      delegate({ spendCap: usdc(6) }, { to: w.wallet() }),
      "DelegationScopeExceeded",
    );
    await refuses(w.pay(root, usdc(5) + 1n), "PerTxCapExceeded");
    await w.pay(root, usdc(5));
    await refuses(w.pay(root, 1n), "SpendCapExceeded");
  });

  it("cannot be widened later by the agent that made it", async () => {
    const child = await delegate();
    const widen = await w.client.buildExtendOathIx({
      user: w.agent.publicKey,
      oath: child,
      newSpendCap: usdc(1_000_000),
      additionalRecipients: [w.thief],
    });
    await refuses(w.client.send([widen], [w.agent]), "DelegatedOath");
  });

  it("is stopped at once when any oath above it ends", async () => {
    const grandchildAgent = w.wallet();
    const child = await delegate();
    const grandchild = await delegate(
      { spendCap: usdc(4) },
      { parent: child, from: helper, to: grandchildAgent },
    );
    await w.pay(grandchild, usdc(1), { signer: grandchildAgent });
    await revoke(child, w.agent);
    await refuses(
      w.pay(grandchild, usdc(1), { signer: grandchildAgent }),
      "ParentOathInactive",
    );
    await w.pay(root, usdc(1));
    await revoke(root, w.user);
    await refuses(
      w.pay(grandchild, usdc(1), { signer: grandchildAgent }),
      "ParentOathInactive",
    );
  });
});

describe("websites can only narrow", () => {
  const sites = ["a.com", "b.com", "c.com", "d.com", "e.com"];
  const tree = new DomainMerkleTree(sites);
  beforeEach(async () => {
    root = await w.createOath(
      { websites: sites, actionTypes: ["Payment", "Delegate"] },
      { oathId: 2n },
    );
    await w.fund(root, usdc(20));
  });

  it("to the same list, one website, or one branch", async () => {
    for (const [i, some] of [
      sites,
      ["c.com"],
      ["e.com"],
      ["a.com", "b.com"],
      sites.slice(0, 4),
    ].entries()) {
      const { root: hash, proof } = tree.narrow(some);
      const child = await delegate(
        { allowedDomainsHash: hash, spendCap: usdc(2) },
        { oathId: BigInt(i + 10), proof },
      );
      const domain = some[0]!;
      const merkleProof = new DomainMerkleTree(some).getProof(domain);
      await w.pay(child, usdc(1), { signer: helper, domain, merkleProof });
    }
    expect(() => tree.narrow(["a.com", "c.com"])).toThrow(/branch/);
  });

  it("never to one the parent does not have", async () => {
    const evil = new DomainMerkleTree(["evil.com"]).root();
    await refuses(
      delegate({ allowedDomainsHash: evil }),
      "DelegationScopeExceeded",
    );
    await refuses(
      delegate({ allowedDomainsHash: evil }, { proof: tree.getProof("a.com") }),
      "DelegationScopeExceeded",
    );
    await refuses(
      delegate({ allowedDomainsHash: new Uint8Array(32) }),
      "DelegationScopeExceeded",
    );
  });
});

describe("a sub-agent cannot fake its way to the purse", () => {
  it("by hiding, skipping, swapping or inventing the oaths above it", async () => {
    const last = w.wallet();
    const child = await delegate();
    const grandchild = await delegate(
      { spendCap: usdc(4) },
      { parent: child, from: helper, to: last },
    );
    const purse = (await w.client.fetchPurse(w.user.publicKey, root))!.address;
    const chain = await w.client.fetchChain(grandchild);
    const pay = (links: typeof chain) =>
      w.pay(grandchild, usdc(1), { signer: last, purse, chain: links });

    await refuses(pay([]), "WrongPurseOwner");
    await refuses(pay([chain[0]!]), "WrongPurseOwner");
    await refuses(pay([chain[1]!]), "BrokenDelegationChain");
    await refuses(pay([chain[1]!, chain[0]!]), "BrokenDelegationChain");
    await refuses(
      pay([{ ...chain[0]!, parentOath: root }]),
      "BrokenDelegationChain",
    );
    await refuses(
      pay([{ ...chain[0]!, pda: root }, chain[1]!]),
      "AccountDiscriminatorMismatch",
    );
    await refuses(
      pay([{ ...chain[0]!, pda: purse }, chain[1]!]),
      "AccountOwnedByWrongProgram",
    );
    await pay(chain);
  });

  it("with an oath two thieves made for themselves", async () => {
    const [boss, runner] = [w.wallet(), w.wallet()];
    const theirs = await w.createOath(
      { recipients: [w.thief], spendCap: usdc(1000), perTxCap: usdc(1000) },
      { user: boss, agent: runner },
    );
    const purse = (await w.client.fetchPurse(w.user.publicKey, root))!.address;
    const steal = { signer: runner, recipient: w.thief, purse };
    await refuses(w.pay(theirs, usdc(5), steal), "WrongPurseOwner");

    const child = await delegate();
    const chain = await w.client.fetchChain(child);
    await refuses(
      w.pay(theirs, usdc(5), { ...steal, chain }),
      "BrokenDelegationChain",
    );
  });

  it("by closing a finished sub-oath and making a bigger one at the same address", async () => {
    const child = await delegate();
    const chain = await w.client.fetchChain(child);
    const purse = (await w.client.fetchPurse(w.user.publicKey, root))!.address;
    const close = async () =>
      w.client.send(
        [
          await w.client.buildCloseOathIx({
            oathPda: child,
            user: w.agent.publicKey,
          }),
        ],
        [w.agent],
      );
    await revoke(child, w.agent);
    await refuses(close(), "OathStillReferenced");
    w.advance(HOUR);
    await refuses(close(), "OathStillReferenced");
    await settle(child);
    await close();

    const again = await w.createOath(
      { recipients: [w.thief], spendCap: usdc(1000), perTxCap: usdc(1000) },
      { user: w.agent, agent: helper },
    );
    expect(again.equals(child)).toBe(true);
    const steal = { signer: helper, recipient: w.thief, purse };
    await refuses(
      w.pay(again, usdc(5), { ...steal, chain }),
      "AccountNotInitialized",
    );
    await refuses(
      w.pay(again, usdc(5), { ...steal, chain: [] }),
      "WrongPurseOwner",
    );
  });
});

describe("unspent budget", () => {
  it("goes back to the parent once, after the sub-oath ends", async () => {
    const child = await delegate();
    await w.pay(child, usdc(2), { signer: helper });
    await refuses(settle(child), "DelegationStillActive");
    const link = (await w.client.fetchDelegationLink(child))!;
    w.advance(HOUR);
    await settle(child);
    expect((await w.oath(root)).spent).toBe(usdc(2));
    await refuses(
      w.client.send([await w.client.buildSettleDelegationIx(link)], [w.bank]),
      "AccountNotInitialized",
    );
    for (let i = 0; i < 3; i++) await w.pay(root, usdc(5));
    await w.pay(root, usdc(3));
    await refuses(w.pay(root, 1n), "SpendCapExceeded");
    expect(await w.dollars(w.shop)).toBe(usdc(20));
  });

  it("is not credited to a new oath that reused the parent's address", async () => {
    const child = await delegate();
    await revoke(root, w.user);
    w.advance(DAY);
    await w.client.send(
      [
        await w.client.buildCloseOathIx({
          oathPda: root,
          user: w.user.publicKey,
        }),
      ],
      [w.user],
    );
    await w.createOath();
    await settle(child);
    expect((await w.oath(root)).spent).toBe(0n);
    expect(await w.client.fetchDelegationLink(child)).toBeNull();
  });
});

describe("cleaning up after a parent has ended", () => {
  it("anyone can revoke the sub-oath, and its stake goes home", async () => {
    const child = await delegate();
    const link = (await w.client.fetchDelegationLink(child))!;
    const cascade = async () =>
      w.client.send(
        [
          await w.client.buildCascadeRevokeDelegatedIx({
            ...link,
            caller: w.bank.publicKey,
          }),
        ],
        [w.bank],
      );
    await refuses(cascade(), "ParentOathStillActive");
    await revoke(root, w.user);
    const before = await w.connection.getBalance(helper.publicKey);
    await cascade();
    expect((await w.connection.getBalance(helper.publicKey)) - before).toBe(
      10_000_000,
    );
    expect((await w.oath(child)).status).toBe("Revoked");
  });
});
