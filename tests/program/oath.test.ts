import { DomainMerkleTree, type OathTerms, usdc } from "@oath-protocol/sdk";
import { Keypair, type PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { DAY, refuses, World } from "./world.js";

let w: World;
beforeEach(async () => {
  w = await World.start();
});

describe("making an oath", () => {
  it("stores exactly what both sides signed", async () => {
    const terms = w.terms({
      websites: ["a.com"],
      actionTypes: ["Payment", "ApiCall"],
    });
    const address = await w.createOath(terms);
    expect(await w.oath(address)).toMatchObject({
      ...terms,
      user: w.user.publicKey,
      agent: w.agent.publicKey,
      status: "Active",
      spent: 0n,
      createdAt: w.now,
    });
  });

  it("needs both signatures", async () => {
    const { ix } = await w.client.buildCreateOathIx({
      user: w.user.publicKey,
      agent: w.agent.publicKey,
      oathId: 1n,
      terms: w.terms(),
    });
    for (const signers of [[w.user], [w.agent]]) {
      await expect(w.client.send([ix], signers)).rejects.toThrow(/Signature/i);
    }
    await w.client.send([ix], [w.user, w.agent]);
    await refuses(w.client.send([ix], [w.user, w.agent]), "AlreadyInUse");
  });

  it("refuses terms that make no sense", async () => {
    const keys = (n: number) =>
      Array.from({ length: n }, () => Keypair.generate().publicKey);
    const bad: [Partial<OathTerms>, Parameters<typeof refuses>[1]][] = [
      [{ stakeAmount: 0n }, "ZeroStake"],
      [{ perTxCap: 0n }, "InvalidCaps"],
      [{ perTxCap: usdc(20) + 1n }, "InvalidCaps"],
      [{ expiry: w.now }, "ExpiryInPast"],
      [{ allowedRecipients: [] }, "EmptyAllowlist"],
      [{ allowedActionTypes: [] }, "EmptyAllowlist"],
      [{ allowedRecipients: [w.shop, w.shop] }, "DuplicateAllowlistEntry"],
      [
        { allowedActionTypes: ["Payment", "Payment"] },
        "DuplicateAllowlistEntry",
      ],
      [{ allowedRecipients: keys(17) }, "TooManyRecipients"],
      [{ allowedActionTypes: Array(9).fill("Payment") }, "TooManyActionTypes"],
      [{ purposeUri: "x".repeat(129) }, "PurposeUriTooLong"],
    ];
    for (const [over, error] of bad) await refuses(w.createOath(over), error);
    await w.createOath({
      allowedRecipients: keys(16),
      perTxCap: usdc(20),
      expiry: w.now + 1,
      purposeUri: "x".repeat(128),
    });
  });
});

describe("raising limits", () => {
  let oath: PublicKey;
  beforeEach(async () => {
    oath = await w.fundedOath();
  });
  type Change = Omit<
    Parameters<World["client"]["buildExtendOathIx"]>[0],
    "user" | "oath"
  >;
  const extend = async (change: Change, by = w.user) =>
    w.client.send(
      [
        await w.client.buildExtendOathIx({
          user: by.publicKey,
          oath,
          ...change,
        }),
      ],
      [by],
    );

  it("is the user's choice, and takes effect at once", async () => {
    const second = Keypair.generate().publicKey;
    await extend({
      newExpiry: w.now + 2 * DAY,
      newSpendCap: usdc(30),
      newPerTxCap: usdc(10),
      additionalRecipients: [second],
    });
    expect(await w.oath(oath)).toMatchObject({
      expiry: w.now + 2 * DAY,
      spendCap: usdc(30),
      perTxCap: usdc(10),
      allowedRecipients: [w.shop, second],
    });
    await w.pay(oath, usdc(10));
    await refuses(
      extend({ newSpendCap: usdc(40) }, w.agent),
      "UnauthorizedSigner",
    );
  });

  it("never lowers them, and never on a finished oath", async () => {
    for (const change of [
      {},
      { newExpiry: w.now + DAY },
      { newSpendCap: usdc(20) - 1n },
      { additionalRecipients: [w.shop] },
    ]) {
      await refuses(extend(change), "InvalidExtension");
    }
    for (const newPerTxCap of [usdc(5) - 1n, usdc(20) + 1n]) {
      await refuses(extend({ newPerTxCap }), "InvalidCaps");
    }
    const many = Array.from({ length: 16 }, () => Keypair.generate().publicKey);
    await refuses(extend({ additionalRecipients: many }), "TooManyRecipients");
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.user],
    );
    await refuses(extend({ newSpendCap: usdc(30) }), "OathNotActive");
  });

  it("cannot bring an expired oath back", async () => {
    w.advance(DAY);
    await refuses(extend({ newExpiry: w.now + DAY }), "OathExpired");
  });
});

describe("declaring actions the chain cannot do", () => {
  const websites = ["api.shop.com", "docs.shop.com"];
  const merkleProof = new DomainMerkleTree(websites).getProof("docs.shop.com");
  let oath: PublicKey;
  beforeEach(async () => {
    oath = await w.createOath({
      websites,
      actionTypes: ["ApiCall", "Payment"],
    });
  });
  const action = (over = {}) => ({
    agent: w.agent.publicKey,
    oath,
    actionType: "ApiCall" as const,
    recipient: w.shop,
    amount: 0n,
    domain: "docs.shop.com",
    merkleProof,
    ...over,
  });
  const record = async (over = {}, signer = w.agent) =>
    w.client.send([await w.client.buildRecordActionIx(action(over))], [signer]);

  it("counts them, free or not", async () => {
    await record();
    await record({ amount: usdc(2) });
    expect(await w.oath(oath)).toMatchObject({
      actionCount: 2,
      spent: usdc(2),
    });
  });

  it("refuses anything outside the oath", async () => {
    await refuses(record({ actionType: "DataRead" }), "UnauthorizedActionType");
    await refuses(record({ recipient: w.thief }), "RecipientNotAllowed");
    await refuses(record({ amount: usdc(6) }), "PerTxCapExceeded");
    await refuses(record({ actionType: "Payment" }), "ZeroAmount");
    await refuses(record({ domain: "evil.com" }), "InvalidDomainProof");
    await refuses(record({ domain: "" }), "InvalidDomainProof");
    const stranger = w.wallet();
    await refuses(
      record({ agent: stranger.publicKey }, stranger),
      "UnauthorizedSigner",
    );
    w.advance(DAY);
    await refuses(record(), "OathExpired");
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.user],
    );
    await refuses(record(), "OathNotActive");
  });

  it("leaves a receipt other programs can read, in strict order", async () => {
    const withReceipt = async (expectedSeq: number, over = {}) => {
      const { ix } = await w.client.buildRecordActionWithReceiptIx({
        ...action(over),
        expectedSeq,
      });
      return w.client.send([ix], [w.agent]);
    };
    await refuses(withReceipt(2), "InvalidReceiptSequence");
    await refuses(withReceipt(1, { domain: "evil.com" }), "InvalidDomainProof");
    await withReceipt(1, { amount: usdc(1) });
    await refuses(withReceipt(1), "AlreadyInUse");
    expect(await w.client.fetchActionReceipt(oath, 1)).toMatchObject({
      oath,
      seq: 1,
      actionType: "ApiCall",
      recipient: w.shop,
      amount: usdc(1),
      recordedAt: w.now,
    });
  });
});

describe("clearing away a finished oath", () => {
  const close = async (oathPda: PublicKey, by = w.user) =>
    w.client.send(
      [await w.client.buildCloseOathIx({ oathPda, user: by.publicKey })],
      [by],
    );

  it("waits for its end and its expiry, then returns the rent", async () => {
    const oath = await w.createOath();
    await refuses(close(oath), "OathNotTerminal");
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.user],
    );
    await refuses(close(oath), "OathStillReferenced");
    w.advance(DAY);
    await refuses(close(oath, w.agent), "UnauthorizedSigner");
    const before = await w.connection.getBalance(w.user.publicKey);
    await close(oath);
    expect(await w.connection.getBalance(w.user.publicKey)).toBeGreaterThan(
      before,
    );
    expect(await w.client.fetchOath(oath)).toBeNull();
  });

  it("is not blocked by someone sending coins to its vault", async () => {
    const oath = await w.createOath();
    const view = await w.oath(oath);
    await w.client.send([await w.client.buildRevokeOathIx(view)], [w.user]);
    w.svm.airdrop(view.stakeVault, 5_000_000n);
    w.advance(DAY);
    await close(oath);
    expect(await w.connection.getBalance(view.stakeVault)).toBe(0);
  });
});

describe("an agent's public name", () => {
  const register = async (authority: Keypair, name: string, metadataUri = "") =>
    w.client.send(
      [
        await w.client.buildRegisterAgentIx({
          authority: authority.publicKey,
          agent: w.agent.publicKey,
          name,
          metadataUri,
        }),
      ],
      [authority, w.agent],
    );

  it("belongs to whoever registered it first with the agent", async () => {
    await register(w.user, "Shopper");
    await register(w.user, "Better Shopper", "https://example.com/a.json");
    expect(await w.client.fetchAgentProfile(w.agent.publicKey)).toMatchObject({
      name: "Better Shopper",
      authority: w.user.publicKey,
    });
    await refuses(register(w.bank, "Impostor"), "UnauthorizedSigner");
    await refuses(register(w.user, "x".repeat(65)), "AgentNameTooLong");
    await refuses(register(w.user, "x", "x".repeat(129)), "MetadataUriTooLong");
  });
});
