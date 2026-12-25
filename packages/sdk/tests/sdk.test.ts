import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_PROGRAM_ID,
  DomainMerkleTree,
  OATH_HEADERS,
  OATH_TEMPLATES,
  OathViolationError,
  buildEd25519AttestationIx,
  buildSlashMessage,
  createGuardedToolDispatcher,
  createHttpOathGate,
  createVercelAiOathTool,
  deriveActionReceiptPda,
  deriveAgentProfilePda,
  deriveConfigPda,
  deriveDelegationLinkPda,
  deriveOathPdas,
  instantiateTemplate,
  verifyActionScope,
  verifyX402OathRequest,
  withOathGuard,
  type OathAccountView,
} from "../src/index.js";

function makeMockOath(overrides: Partial<OathAccountView> = {}): OathAccountView {
  const user = Keypair.generate().publicKey;
  const agent = Keypair.generate().publicKey;
  const recipient = Keypair.generate().publicKey;
  const { oath, oathBump, vault, vaultBump } = deriveOathPdas(user, agent, 1n);

  return {
    oathPda: oath,
    user,
    agent,
    oathId: 1n,
    purposeHash: new Uint8Array(32),
    purposeUri: "oath://test",
    spendCap: 200_000_000n,
    spent: 0n,
    perTxCap: 60_000_000n,
    stakeAmount: 50_000_000n,
    stakeVault: vault,
    allowedActionTypes: ["Payment", "ApiCall"],
    allowedRecipients: [recipient],
    allowedDomainsHash: new Uint8Array(32),
    expiry: Math.floor(Date.now() / 1000) + 3600,
    createdAt: Math.floor(Date.now() / 1000) - 60,
    status: "Active",
    actionCount: 0,
    bump: oathBump,
    vaultBump,
    ...overrides,
  };
}

describe("@oath-protocol/sdk", () => {
  it("derives deterministic PDAs for oath, vault, config, agent, and delegation", () => {
    const user = Keypair.generate().publicKey;
    const agent = Keypair.generate().publicKey;
    const a = deriveOathPdas(user, agent, 42n);
    const b = deriveOathPdas(user, agent, 42n);
    expect(a.oath.toBase58()).toBe(b.oath.toBase58());
    expect(a.vault.toBase58()).toBe(b.vault.toBase58());

    const [cfg] = deriveConfigPda(DEFAULT_PROGRAM_ID);
    const [prof] = deriveAgentProfilePda(agent, DEFAULT_PROGRAM_ID);
    const [link] = deriveDelegationLinkPda(a.oath, DEFAULT_PROGRAM_ID);
    const find = (...seeds: Buffer[]) =>
      PublicKey.findProgramAddressSync(seeds, DEFAULT_PROGRAM_ID)[0];
    expect(cfg.toBase58()).toBe(find(Buffer.from("config")).toBase58());
    expect(prof.toBase58()).toBe(
      find(Buffer.from("agent"), agent.toBuffer()).toBase58(),
    );
    expect(link.toBase58()).toBe(
      find(Buffer.from("delegation"), a.oath.toBuffer()).toBase58(),
    );
  });

  it("builds and verifies sorted-pair SHA-256 DomainMerkleTree proofs", () => {
    const tree = new DomainMerkleTree([
      "api.jup.ag",
      "places.googleapis.com",
      "x402.oath.fi",
      "api.stripe.com",
      "api.helius.xyz",
    ]);

    const root = tree.root();
    expect(root.length).toBe(32);

    for (const domain of tree.domains) {
      const proof = tree.getProof(domain);
      expect(DomainMerkleTree.verify(domain, proof, root)).toBe(true);
      // Mixed casing & whitespace normalization must match on-chain merkle.rs
      expect(
        DomainMerkleTree.verify(`  ${domain.toUpperCase()} `, proof, root),
      ).toBe(true);
    }

    const validProof = tree.getProof("api.jup.ag");
    expect(DomainMerkleTree.verify("evil-drainer.xyz", validProof, root)).toBe(
      false,
    );
  });

  it("verifyActionScope enforces status, expiry, action type, recipient, caps, and domain Merkle proof", () => {
    const tree = new DomainMerkleTree(["api.jup.ag", "x402.oath.fi"]);
    const oath = makeMockOath({ allowedDomainsHash: tree.root() });
    const recipient = oath.allowedRecipients[0]!;

    const ok = verifyActionScope(oath, {
      actionType: "Payment",
      recipient,
      amount: 50_000_000n,
      domain: "api.jup.ag",
      merkleProof: tree.getProof("api.jup.ag"),
    });
    expect(ok).toEqual({ allowed: true, remainingBudgetAfter: 150_000_000n });

    // Zero-amount ApiCall allowed, zero-amount Payment blocked
    expect(
      verifyActionScope(oath, {
        actionType: "ApiCall",
        recipient,
        amount: 0n,
        domain: "api.jup.ag",
        merkleProof: tree.getProof("api.jup.ag"),
      }).allowed,
    ).toBe(true);

    expect(
      verifyActionScope(oath, {
        actionType: "Payment",
        recipient,
        amount: 0n,
      }),
    ).toMatchObject({ allowed: false, code: "ZeroAmount" });

    // Unwhitelisted recipient
    expect(
      verifyActionScope(oath, {
        actionType: "Payment",
        recipient: Keypair.generate().publicKey,
        amount: 10_000_000n,
      }),
    ).toMatchObject({ allowed: false, code: "RecipientNotAllowed" });

    // Per-tx cap exceeded
    expect(
      verifyActionScope(oath, {
        actionType: "Payment",
        recipient,
        amount: 70_000_000n,
      }),
    ).toMatchObject({ allowed: false, code: "PerTxCapExceeded" });

    // Spend cap exceeded
    const nearCap = makeMockOath({ spent: 180_000_000n });
    expect(
      verifyActionScope(nearCap, {
        actionType: "Payment",
        recipient: nearCap.allowedRecipients[0]!,
        amount: 30_000_000n,
      }),
    ).toMatchObject({ allowed: false, code: "SpendCapExceeded" });

    // Invalid domain proof
    expect(
      verifyActionScope(oath, {
        actionType: "Payment",
        recipient,
        amount: 10_000_000n,
        domain: "evil.xyz",
        merkleProof: tree.getProof("api.jup.ag"),
      }),
    ).toMatchObject({ allowed: false, code: "InvalidDomainProof" });
  });

  it("withOathGuard executes tool ONLY after on-chain recordAction succeeds and fails closed on violation", async () => {
    const oath = makeMockOath();
    const recipient = oath.allowedRecipients[0]!;
    const toolFn = vi.fn(async (input: { amount: bigint }, tx: string) => ({
      booked: true,
      tx,
      amount: input.amount,
    }));
    const recordAction = vi.fn(async () => "5mockTxSignature111111111111111111");

    const guarded = withOathGuard({
      transport: {
        fetchOath: async () => oath,
        recordAction,
      },
      oathPda: oath.oathPda,
      extractIntent: (input: { recipient: PublicKey; amount: bigint }) => ({
        actionType: "Payment",
        recipient: input.recipient,
        amount: input.amount,
      }),
      toolFn,
    });

    // Happy path
    const res = await guarded({ recipient, amount: 25_000_000n });
    expect(res.signature).toBe("5mockTxSignature111111111111111111");
    expect(toolFn).toHaveBeenCalledTimes(1);
    expect(recordAction).toHaveBeenCalledTimes(1);

    // Out-of-scope attack -> fails closed BEFORE recordAction or toolFn runs
    await expect(
      guarded({ recipient: Keypair.generate().publicKey, amount: 25_000_000n }),
    ).rejects.toThrow(OathViolationError);
    expect(toolFn).toHaveBeenCalledTimes(1);
    expect(recordAction).toHaveBeenCalledTimes(1);
  });

  it("verifyX402OathRequest enforces headers, Active status, and scope", async () => {
    const oath = makeMockOath();
    const recipient = oath.allowedRecipients[0]!;

    // Missing header -> 402
    const missing = await verifyX402OathRequest({
      headers: {},
      fetchOath: async () => oath,
    });
    expect(missing).toMatchObject({ ok: false, status: 402 });

    // Revoked oath -> 403
    const revoked = await verifyX402OathRequest({
      headers: { [OATH_HEADERS.oathPda]: oath.oathPda.toBase58() },
      fetchOath: async () => ({ ...oath, status: "Revoked" }),
    });
    expect(revoked).toMatchObject({
      ok: false,
      status: 403,
      code: "OathNotActive",
    });

    // Active & in-scope -> ok
    const valid = await verifyX402OathRequest({
      headers: {
        [OATH_HEADERS.oathPda]: oath.oathPda.toBase58(),
        [OATH_HEADERS.oathTx]: "tx123",
      },
      fetchOath: async () => oath,
      expectedIntent: {
        actionType: "Payment",
        recipient,
        amount: 20_000_000n,
      },
    });
    expect(valid).toMatchObject({ ok: true, oathTx: "tx123" });
  });

  it("builds valid 96-byte slash attestation messages and Ed25519 precompile ix", () => {
    const oracle = Keypair.generate();
    const oathPda = Keypair.generate().publicKey;
    const sig = new Uint8Array(64).fill(3);
    const msg = buildSlashMessage(oathPda, sig);
    expect(msg.length).toBe(96);

    const ix = buildEd25519AttestationIx({
      oraclePrivateKey: oracle.secretKey,
      oathPda,
      violationTxSig: sig,
    });
    expect(ix.data.length).toBeGreaterThan(96);
  });

  it("provides instantiable production Oath templates", () => {
    expect(OATH_TEMPLATES.length).toBeGreaterThanOrEqual(5);
    const custom = instantiateTemplate("defi-swap-guard", {
      spendCapUsdc: 1000,
    });
    expect(custom.spendCapUsdc).toBe(1000);
    expect(custom.allowedDomains).toContain("api.jup.ag");
  });

  it("derives deterministic ActionReceipt PDAs and enforces framework adapters", async () => {
    const oath = makeMockOath();
    const recipient = oath.allowedRecipients[0]!;
    const [r1] = deriveActionReceiptPda(oath.oathPda, 1);
    const [r2] = deriveActionReceiptPda(oath.oathPda, 2);
    expect(r1.toBase58()).not.toBe(r2.toBase58());

    const transport = {
      fetchOath: async () => oath,
      recordAction: vi.fn(async () => "5adapterTxSig"),
    };

    // Vercel AI SDK adapter
    const aiTool = createVercelAiOathTool({
      description: "Pay merchant",
      parameters: { type: "object" },
      transport,
      oathPda: oath.oathPda,
      extractIntent: (i: { recipient: PublicKey; amount: bigint }) => ({
        actionType: "Payment",
        recipient: i.recipient,
        amount: i.amount,
      }),
      execute: async (i, tx) => ({ ok: true, tx, amount: i.amount }),
    });
    const aiRes = await aiTool.execute({ recipient, amount: 15_000_000n });
    expect(aiRes.output.ok).toBe(true);

    // Function-calling dispatcher
    const dispatcher = createGuardedToolDispatcher({
      transport,
      oathPda: oath.oathPda,
      tools: {
        pay: {
          extractIntent: (i: { recipient: PublicKey; amount: bigint }) => ({
            actionType: "Payment",
            recipient: i.recipient,
            amount: i.amount,
          }),
          handler: async (_i, tx) => ({ settled: tx }),
        },
      },
    });
    expect(dispatcher.toolNames).toEqual(["pay"]);
    const dRes = await dispatcher.dispatch("pay", { recipient, amount: 10_000_000n });
    expect(dRes.signature).toBe("5adapterTxSig");

    // HTTP Fetch API gate
    const gate = createHttpOathGate({ fetchOath: async () => oath });
    const badReq = new Request("https://api.example.com/book");
    const badRes = await gate(badReq);
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) expect(badRes.response.status).toBe(402);

    const goodReq = new Request("https://api.example.com/book", {
      headers: { [OATH_HEADERS.oathPda]: oath.oathPda.toBase58() },
    });
    const goodRes = await gate(goodReq);
    expect(goodRes.ok).toBe(true);
  });
});
