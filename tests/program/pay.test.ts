import {
  ACTION_TYPES,
  derivePurse,
  domainLeaf,
  DomainMerkleTree,
  usdc,
} from "@oath-protocol/sdk";
import {
  createApproveInstruction,
  createCloseAccountInstruction,
  createRevokeInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Keypair, SystemProgram } from "@solana/web3.js";
import { FailedTransactionMetadata } from "litesvm";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

import { DAY, refuses, World } from "./world.js";

let w: World;
beforeEach(async () => {
  w = await World.start();
});

const wallet = (owner: { publicKey: Keypair["publicKey"] }) =>
  getAssociatedTokenAddressSync(w.usd, owner.publicKey, true);

describe("the agent can pay", () => {
  it("a shop on the list, and it counts against the budget", async () => {
    const oath = await w.fundedOath();
    await w.pay(oath, usdc(3));
    await w.pay(oath, usdc(5));
    expect(await w.dollars(w.shop)).toBe(usdc(8));
    expect(await w.oath(oath)).toMatchObject({
      spent: usdc(8),
      actionCount: 2,
    });
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toMatchObject({
      balance: usdc(12),
      approved: usdc(12),
    });
  });

  it("with an empty wallet, when someone else pays the network fee", async () => {
    const oath = await w.fundedOath();
    const lamports = await w.connection.getBalance(w.agent.publicKey);
    await w.client.send(
      [
        SystemProgram.transfer({
          fromPubkey: w.agent.publicKey,
          toPubkey: w.bank.publicKey,
          lamports,
        }),
      ],
      [w.bank, w.agent],
    );
    expect(await w.connection.getBalance(w.agent.publicKey)).toBe(0);
    await w.pay(oath, usdc(5));
    expect(await w.dollars(w.shop)).toBe(usdc(5));
  });
});

describe("the agent cannot take the money", () => {
  it("with its own key and the token program", async () => {
    const oath = await w.fundedOath();
    const purse = (await w.client.fetchPurse(w.user.publicKey, oath))!.address;
    const agent = w.agent.publicKey;
    const thief = getAssociatedTokenAddressSync(w.usd, w.thief);
    for (const ix of [
      createTransferInstruction(purse, thief, agent, usdc(1)),
      createApproveInstruction(purse, agent, agent, usdc(1)),
    ]) {
      await refuses(w.client.send([ix], [w.agent]), "TokenOwnerMismatch");
    }
    // The owner can empty it, so the instructions themselves are sound. The
    // agent still cannot close the empty account to pocket its rent.
    const empty = createTransferInstruction(
      purse,
      thief,
      w.user.publicKey,
      usdc(20),
    );
    await w.client.send([empty], [w.user]);
    const close = createCloseAccountInstruction(purse, agent, agent);
    await refuses(w.client.send([close], [w.agent]), "TokenOwnerMismatch");
  });

  it("by paying someone who is not on the list", async () => {
    const oath = await w.fundedOath();
    await refuses(
      w.pay(oath, usdc(1), { recipient: w.thief }),
      "RecipientNotAllowed",
    );
    await w.pay(oath, usdc(1));
  });

  it("by paying too much at once", async () => {
    const oath = await w.fundedOath();
    await refuses(w.pay(oath, usdc(5) + 1n), "PerTxCapExceeded");
    await w.pay(oath, usdc(5));
  });

  it("by paying too much in total", async () => {
    const oath = await w.createOath();
    await w.fund(oath, usdc(50));
    for (let i = 0; i < 4; i++) await w.pay(oath, usdc(5));
    await refuses(w.pay(oath, 1n), "SpendCapExceeded");
    expect(await w.dollars(w.shop)).toBe(usdc(20));
  });

  it("after the oath expires", async () => {
    const oath = await w.fundedOath();
    w.advance(DAY - 1);
    await w.pay(oath, usdc(1));
    w.advance(1);
    await refuses(w.pay(oath, usdc(1)), "OathExpired");
  });

  it("after the user ends the oath", async () => {
    const oath = await w.fundedOath();
    await w.pay(oath, usdc(1));
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.user],
    );
    await refuses(w.pay(oath, usdc(1)), "OathNotActive");
  });

  it("with an oath that belongs to another agent", async () => {
    const oath = await w.fundedOath();
    await refuses(
      w.pay(oath, usdc(1), { signer: w.wallet() }),
      "UnauthorizedSigner",
    );
  });

  it("with an oath that does not cover payments", async () => {
    const oath = await w.fundedOath({ allowedActionTypes: ["ApiCall"] });
    await refuses(w.pay(oath, usdc(1)), "UnauthorizedActionType");
  });

  it("with a payment of nothing", async () => {
    const oath = await w.fundedOath();
    await refuses(w.pay(oath, 0n), "ZeroAmount");
  });

  it("by declaring spending first and paying the same budget twice", async () => {
    const oath = await w.fundedOath({ actionTypes: ["Payment", "ApiCall"] });
    const declare = await w.client.buildRecordActionIx({
      agent: w.agent.publicKey,
      oath,
      actionType: "ApiCall",
      recipient: w.shop,
      amount: usdc(5),
    });
    for (let i = 0; i < 3; i++) await w.client.send([declare], [w.agent]);
    await w.pay(oath, usdc(5));
    await refuses(w.pay(oath, 1n), "SpendCapExceeded");
  });
});

describe("the user stays in charge of the money", () => {
  it("and can take it all back without the Oath program", async () => {
    const oath = await w.fundedOath();
    await w.pay(oath, usdc(5));
    const ixs = await w.client.buildClosePurseIxs({
      user: w.user.publicKey,
      oath,
    });
    expect(ixs.map((ix) => ix.programId.toBase58().slice(0, 8))).toEqual([
      "Tokenkeg",
      "Tokenkeg",
    ]);
    await w.client.send(ixs, [w.user]);
    expect(await w.dollars(w.user.publicKey)).toBe(usdc(95));
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toBeNull();
  });

  it("because the token program also enforces the approved amount", async () => {
    const oath = await w.createOath();
    await w.fund(oath, usdc(20), usdc(4));
    await refuses(w.pay(oath, usdc(5)), "TokenInsufficientFunds");
    await w.pay(oath, usdc(4));
    await refuses(w.pay(oath, 1n), "PurseNotApproved");
  });

  it("and can withdraw the approval with any wallet", async () => {
    const oath = await w.fundedOath();
    const purse = (await w.client.fetchPurse(w.user.publicKey, oath))!.address;
    await w.client.send(
      [createRevokeInstruction(purse, w.user.publicKey)],
      [w.user],
    );
    await refuses(w.pay(oath, usdc(1)), "PurseNotApproved");
  });

  it("even if someone sends coins to the purse's address before it exists", async () => {
    const oath = await w.createOath();
    w.svm.airdrop(derivePurse(w.user.publicKey, oath), 1_000_000n);
    await w.fund(oath, usdc(5));
    await w.pay(oath, usdc(5));
  });

  it("and can add more later", async () => {
    const oath = await w.createOath();
    await w.fund(oath, usdc(5));
    await w.pay(oath, usdc(5));
    await w.fund(oath, usdc(10));
    await w.pay(oath, usdc(5));
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toMatchObject({
      balance: usdc(5),
      approved: usdc(5),
    });
  });

  it("even if a stranger's account has approved the oath", async () => {
    const oath = await w.fundedOath();
    const stranger = w.wallet();
    await w.give(stranger.publicKey, usdc(9));
    const theirs = wallet(stranger);
    const approve = createApproveInstruction(
      theirs,
      oath,
      stranger.publicKey,
      usdc(9),
    );
    await w.client.send([approve], [stranger]);
    await refuses(w.pay(oath, usdc(1), { purse: theirs }), "WrongPurseOwner");
  });

  it("and other tokens they own are out of reach", async () => {
    const oath = await w.fundedOath();
    const other = await w.createDollars(w.bank);
    await w.giveDollars(w.bank, other, w.user.publicKey, usdc(1));
    await w.giveDollars(w.bank, other, w.shop, 0n);
    const theirs = getAssociatedTokenAddressSync(other, w.user.publicKey);
    await refuses(
      w.pay(oath, usdc(1), { purse: theirs, mint: other }),
      "PurseNotApproved",
    );
    await refuses(w.pay(oath, usdc(1), { mint: other }), "ConstraintTokenMint");
  });
});

describe("an oath that limits websites", () => {
  const websites = ["api.shop.com", "docs.shop.com", "pay.shop.com"];
  const tree = new DomainMerkleTree(websites);

  it("needs proof that the website is on the list", async () => {
    const oath = await w.fundedOath({ websites });
    const merkleProof = tree.getProof("pay.shop.com");
    await refuses(w.pay(oath, usdc(1)), "InvalidDomainProof");
    await refuses(
      w.pay(oath, usdc(1), { domain: "evil.com", merkleProof }),
      "InvalidDomainProof",
    );
    await refuses(
      w.pay(oath, usdc(1), { domain: "api.shop.com", merkleProof }),
      "InvalidDomainProof",
    );
    await w.pay(oath, usdc(1), { domain: " Pay.Shop.com", merkleProof });
  });

  it("refuses oversized names and proofs", async () => {
    const oath = await w.fundedOath({ websites });
    await refuses(
      w.pay(oath, usdc(1), { domain: "a".repeat(254) }),
      "DomainTooLong",
    );
    await refuses(
      w.pay(oath, usdc(1), {
        domain: "a",
        merkleProof: Array.from({ length: 17 }, () => new Uint8Array(32)),
      }),
      "MerkleProofTooDeep",
    );
  });
});

describe("the largest payment the rules allow", () => {
  it("fits in the 150,000 units of work the SDK asks for", async () => {
    // Sixteen recipients with the shop last, a website list that needs a
    // 16-step proof, and three levels of sub-agents.
    const recipients = [
      ...Array.from({ length: 15 }, () => Keypair.generate().publicKey),
      w.shop,
    ];
    const merkleProof = Array.from({ length: 16 }, (_, i) =>
      new Uint8Array(32).fill(i + 1),
    );
    const allowedDomainsHash = merkleProof.reduce<Uint8Array>(
      (node, sibling) =>
        createHash("sha256")
          .update(Buffer.concat([node, sibling].sort(Buffer.compare)))
          .digest(),
      domainLeaf("shop.example"),
    );
    const terms = {
      recipients,
      actionTypes: [...ACTION_TYPES],
      allowedDomainsHash: Uint8Array.from(allowedDomainsHash),
    };
    const people = [w.agent, w.wallet(), w.wallet(), w.wallet()] as const;
    let oath = await w.createOath(terms);
    await w.fund(oath, usdc(20));
    for (const depth of [1, 2, 3] as const) {
      const [boss, helper] = [people[depth - 1]!, people[depth]!];
      const hire = await w.client.buildDelegateOathIx({
        delegator: boss.publicKey,
        subAgent: helper.publicKey,
        parentOath: oath,
        chain: await w.client.fetchChain(await w.oath(oath)),
        oathId: w.newId(),
        terms: w.terms({ ...terms, perTxCap: usdc(2) }),
      });
      await w.client.send([hire.ix], [boss, helper]);
      oath = hire.oath;
    }
    const signature = await w.pay(oath, usdc(1), {
      signer: people[3],
      domain: "shop.example",
      merkleProof,
    });
    const result = w.connection.result(signature);
    if (!result || result instanceof FailedTransactionMetadata) {
      throw new Error("The payment failed");
    }
    expect(Number(result.computeUnitsConsumed())).toBeLessThan(150_000);
  });
});
