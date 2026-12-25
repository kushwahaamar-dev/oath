import {
  deriveActionReceiptPda,
  deriveAgentProfilePda,
  deriveConfigPda,
  deriveOathPda,
  deriveVaultPda,
  DomainMerkleTree,
  MAX_OATH_SECS,
  type OathTerms,
  usdc,
} from "@oath-protocol/sdk";
import { Keypair, type PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { DAY, HOUR, refuses, World } from "./world.js";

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
      parent: null,
      depth: 0,
      keeperFee: 0n,
    });
  });

  it("needs both signatures", async () => {
    const { ix } = await w.client.buildCreateOathIx({
      user: w.user.publicKey,
      agent: w.agent.publicKey,
      oathId: w.newId(),
      terms: w.terms(),
    });
    for (const signers of [[w.user], [w.agent]]) {
      await expect(w.client.send([ix], signers)).rejects.toThrow(/Signature/i);
    }
    await w.client.send([ix], [w.user, w.agent]);
    await refuses(w.client.send([ix], [w.user, w.agent]), "AlreadyInUse");
  });

  it("needs two different keys, or the agent could spend without it", async () => {
    const { ix } = await w.client.buildCreateOathIx({
      user: w.user.publicKey,
      agent: w.user.publicKey,
      terms: w.terms(),
      oathId: w.newId(),
    });
    await refuses(w.client.send([ix], [w.user]), "AgentIsUser");
  });

  it("refuses terms that make no sense", async () => {
    const keys = (n: number) =>
      Array.from({ length: n }, () => Keypair.generate().publicKey);
    const bad: [Partial<OathTerms>, Parameters<typeof refuses>[1]][] = [
      [{ stakeAmount: 0n }, "ZeroStake"],
      [{ perTxCap: 0n }, "InvalidCaps"],
      [{ perTxCap: usdc(20) + 1n }, "InvalidCaps"],
      [{ expiry: w.now }, "ExpiryInPast"],
      [{ expiry: w.now + MAX_OATH_SECS + 1 }, "ExpiryTooFar"],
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
    "user" | "agent" | "oath"
  >;
  const extend = async (change: Change, by = w.user, agent?: Keypair) =>
    w.client.send(
      [
        await w.client.buildExtendOathIx({
          user: by.publicKey,
          agent: agent?.publicKey,
          oath,
          ...change,
        }),
      ],
      agent ? [by, agent] : [by],
    );
  const move = (newExpiry: number, agent?: Keypair) =>
    extend({ newExpiry }, w.user, agent);

  it("is the user's choice, and takes effect at once", async () => {
    const second = Keypair.generate().publicKey;
    await extend({
      newSpendCap: usdc(30),
      newPerTxCap: usdc(10),
      additionalRecipients: [second],
    });
    expect(await w.oath(oath)).toMatchObject({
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

  it("needs the agent to move the end, because its stake waits", async () => {
    await refuses(move(w.now + 2 * DAY), "UnauthorizedSigner");
    await refuses(move(w.now + 2 * DAY, w.wallet()), "UnauthorizedSigner");
    await move(w.now + MAX_OATH_SECS, w.agent);
    expect((await w.oath(oath)).expiry).toBe(w.now + MAX_OATH_SECS);
    await refuses(move(w.now + MAX_OATH_SECS + 1, w.agent), "ExpiryTooFar");
  });

  it("never lowers them, and never on a finished oath", async () => {
    for (const change of [
      {},
      { newSpendCap: usdc(20) - 1n },
      { additionalRecipients: [w.shop] },
    ]) {
      await refuses(extend(change), "InvalidExtension");
    }
    await refuses(move(w.now + DAY, w.agent), "InvalidExtension");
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
    await refuses(move(w.now + DAY, w.agent), "OathExpired");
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

  it("returns the rent, and no other oath can ever have its address", async () => {
    const oathId = w.newId();
    const oath = await w.createOath({}, { oathId });
    await refuses(close(oath), "OathNotTerminal");
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.user],
    );
    // As long as the id would still pass for the current time, it stays.
    w.advance(HOUR);
    await refuses(close(oath), "TooSoonToClose");
    w.advance(1);
    await refuses(close(oath, w.agent), "UnauthorizedSigner");
    const before = await w.connection.getBalance(w.user.publicKey);
    await close(oath);
    expect(await w.connection.getBalance(w.user.publicKey)).toBeGreaterThan(
      before,
    );
    expect(await w.client.fetchOath(oath)).toBeNull();
    await refuses(w.createOath({}, { oathId }), "IdNotCurrent");
    const early = BigInt(w.now + HOUR + 1) * 1000n;
    await refuses(w.createOath({}, { oathId: early }), "IdNotCurrent");
  });

  it("is not blocked by someone sending coins to its vault", async () => {
    const oath = await w.createOath();
    const view = await w.oath(oath);
    await w.client.send([await w.client.buildRevokeOathIx(view)], [w.user]);
    w.svm.airdrop(view.stakeVault, 5_000_000n);
    w.advance(HOUR + 1);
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

describe("coins a stranger sends to an address before its account exists", () => {
  it("stop nothing", async () => {
    const least = w.svm.minimumBalanceForRentExemption(0n);
    const agent = w.agent.publicKey;
    const oathId = w.newId();
    const oath = deriveOathPda(w.user.publicKey, agent, oathId)[0];
    const [vault] = deriveVaultPda(oath);
    for (const address of [
      deriveConfigPda()[0],
      deriveAgentProfilePda(agent)[0],
      oath,
      vault,
      deriveActionReceiptPda(oath, 1)[0],
    ]) {
      w.svm.airdrop(address, least);
    }

    w.setUpgradeAuthority(w.bank.publicKey);
    const configure = await w.client.buildInitializeConfigIx({
      authority: w.bank.publicKey,
      judge: w.bank.publicKey,
      keeperFeeLamports: 0n,
      minStakeLamports: 0n,
    });
    const register = await w.client.buildRegisterAgentIx({
      authority: agent,
      agent,
      name: "Shopper",
    });
    await w.client.send([configure, register], [w.bank, w.agent]);
    await w.createOath({}, { oathId });
    const { ix } = await w.client.buildRecordActionWithReceiptIx({
      agent,
      oath,
      expectedSeq: 1,
      actionType: "Payment",
      recipient: w.shop,
      amount: 1n,
    });
    await w.client.send([ix], [w.agent]);

    // The coins in the vault go to the agent with its stake.
    const before = await w.connection.getBalance(agent);
    const revoke = await w.client.buildRevokeOathIx(await w.oath(oath));
    await w.client.send([revoke], [w.user]);
    expect((await w.connection.getBalance(agent)) - before).toBe(
      10_000_000 + Number(least),
    );
  });
});
