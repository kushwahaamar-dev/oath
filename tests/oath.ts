import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import {
  Ed25519Program,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  Transaction,
} from "@solana/web3.js";
import { expect } from "chai";
import { createHash } from "crypto";
import * as fs from "fs";
import * as crypto from "crypto";

import { Oath } from "../target/types/oath";

function sha256(...chunks: Buffer[]): Buffer {
  const h = crypto.createHash("sha256");
  for (const c of chunks) h.update(c);
  return h.digest();
}

function domainLeaf(domain: string): Buffer {
  return sha256(
    Buffer.from("oath:domain:"),
    Buffer.from(domain.trim().toLowerCase(), "utf8"),
  );
}

function hashPair(a: Buffer, b: Buffer): Buffer {
  return Buffer.compare(a, b) <= 0 ? sha256(a, b) : sha256(b, a);
}

function buildDomainMerkleTree(domains: string[]) {
  const leaves = domains.map((d) => domainLeaf(d));
  const layers: Buffer[][] = [leaves];
  while (layers[layers.length - 1].length > 1) {
    const prev = layers[layers.length - 1];
    const next: Buffer[] = [];
    for (let i = 0; i < prev.length; i += 2) {
      if (i + 1 < prev.length) {
        next.push(hashPair(prev[i], prev[i + 1]));
      } else {
        next.push(prev[i]);
      }
    }
    layers.push(next);
  }
  const root = layers[layers.length - 1][0];
  function getProof(domain: string): number[][] {
    let idx = domains.findIndex(
      (d) => d.trim().toLowerCase() === domain.trim().toLowerCase(),
    );
    if (idx === -1) throw new Error(`domain not in tree: ${domain}`);
    const proof: number[][] = [];
    for (let l = 0; l < layers.length - 1; l++) {
      const layer = layers[l];
      const pairIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
      if (pairIdx < layer.length) {
        proof.push(Array.from(layer[pairIdx]));
      }
      idx = Math.floor(idx / 2);
    }
    return proof;
  }
  return { root: Array.from(root), getProof };
}

const ORACLE_KEYPAIR_PATH = "keys/oracle.json";

/**
 * Load a keypair the anchor CLI wrote to disk as a JSON byte array.
 */
function loadKeypair(path: string): Keypair {
  const secret = Uint8Array.from(JSON.parse(fs.readFileSync(path, "utf8")));
  return Keypair.fromSecretKey(secret);
}

/**
 * Derive the oath PDA and its stake-vault PDA for a given
 * (user, agent, oath_id) triple.
 */
function deriveOathPdas(
  programId: PublicKey,
  user: PublicKey,
  agent: PublicKey,
  oathId: BN,
) {
  const [oath] = PublicKey.findProgramAddressSync(
    [
      Buffer.from("oath"),
      user.toBuffer(),
      agent.toBuffer(),
      oathId.toArrayLike(Buffer, "le", 8),
    ],
    programId,
  );
  const [vault] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), oath.toBuffer()],
    programId,
  );
  return { oath, vault };
}

/** Shape that satisfies Anchor's `CreateOathArgs` without the Borsh magic. */
interface CreateOathArgsLike {
  oathId: BN;
  purposeHash: number[];
  purposeUri: string;
  spendCap: BN;
  perTxCap: BN;
  stakeAmount: BN;
  allowedActionTypes: { [k: string]: Record<string, never> }[];
  allowedRecipients: PublicKey[];
  allowedDomainsHash: number[];
  expiry: BN;
}

function zeroHash(): number[] {
  return Array(32).fill(0);
}

/**
 * Build an Ed25519 precompile instruction that attests the oracle
 * signed `oath_pda || violation_tx_sig`. Matches the parser in the
 * on-chain `slash` handler.
 */
function buildOracleAttestationIx(
  oraclePrivateKey: Uint8Array,
  oathPda: PublicKey,
  violationTxSig: Uint8Array,
) {
  const message = Buffer.concat([oathPda.toBuffer(), Buffer.from(violationTxSig)]);
  return Ed25519Program.createInstructionWithPrivateKey({
    privateKey: oraclePrivateKey,
    message,
  });
}

function errorCodeOf(err: unknown): string | undefined {
  const e = err as any;
  return e?.error?.errorCode?.code;
}

describe("oath program", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.Oath as Program<Oath>;

  const configAddress = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId,
  )[0];

  const deployer = (provider.wallet as anchor.Wallet).payer;
  const user = loadKeypair("keys/user.json");
  const agent = loadKeypair("keys/agent.json");
  const attacker = loadKeypair("keys/attacker.json");
  const oracle = loadKeypair(ORACLE_KEYPAIR_PATH);

  /** Monotonic oath id so each test uses a fresh PDA. */
  let nextOathId = 1;

  async function fund(to: PublicKey, sol: number) {
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: deployer.publicKey,
        toPubkey: to,
        lamports: Math.floor(sol * LAMPORTS_PER_SOL),
      }),
    );
    await provider.sendAndConfirm(tx, [deployer]);
  }

  function makeArgs(overrides: Partial<CreateOathArgsLike> = {}): CreateOathArgsLike {
    const now = Math.floor(Date.now() / 1000);
    return {
      oathId: new BN(nextOathId++),
      purposeHash: zeroHash(),
      purposeUri: "mongo://test",
      spendCap: new BN(200_000_000), // 200 USDC micro-units
      perTxCap: new BN(60_000_000),
      stakeAmount: new BN(0.5 * LAMPORTS_PER_SOL),
      allowedActionTypes: [{ payment: {} }, { apiCall: {} }],
      allowedRecipients: [attacker.publicKey /* placeholder, overridden */],
      allowedDomainsHash: zeroHash(),
      expiry: new BN(now + 3600),
      ...overrides,
    };
  }

  function argsWithRecipient(
    recipient: PublicKey,
    overrides: Partial<CreateOathArgsLike> = {},
  ): CreateOathArgsLike {
    return makeArgs({ allowedRecipients: [recipient], ...overrides });
  }

  async function createOath(
    args: CreateOathArgsLike,
    signers: { user: Keypair; agent: Keypair } = { user, agent },
  ) {
    const { oath, vault } = deriveOathPdas(
      program.programId,
      signers.user.publicKey,
      signers.agent.publicKey,
      args.oathId,
    );

    await program.methods
      .createOath(args as any)
      .accounts({
        user: signers.user.publicKey,
        agent: signers.agent.publicKey,
        oath,
        stakeVault: vault,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([signers.user, signers.agent])
      .rpc();

    return { oath, vault };
  }

  before(async () => {
    for (const kp of [user, agent, attacker]) {
      await fund(kp.publicKey, 25);
    }
  });

  it("creates an oath successfully", async () => {
    const recipient = Keypair.generate().publicKey;
    const args = argsWithRecipient(recipient);
    const { oath, vault } = await createOath(args);

    const oathAccount = await program.account.oath.fetch(oath);
    expect(oathAccount.user.toBase58()).to.equal(user.publicKey.toBase58());
    expect(oathAccount.agent.toBase58()).to.equal(agent.publicKey.toBase58());
    expect(oathAccount.stakeAmount.toString()).to.equal(args.stakeAmount.toString());
    expect(oathAccount.spent.toString()).to.equal("0");
    expect(oathAccount.actionCount).to.equal(0);
    expect((oathAccount.status as any).active).to.not.be.undefined;

    const vaultBalance = await provider.connection.getBalance(vault);
    expect(vaultBalance).to.equal(args.stakeAmount.toNumber());
  });

  it("rejects oath with zero stake", async () => {
    const args = argsWithRecipient(Keypair.generate().publicKey, {
      stakeAmount: new BN(0),
    });
    try {
      await createOath(args);
      expect.fail("expected ZeroStake revert");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("ZeroStake");
    }
  });

  it("rejects an oath with an empty recipient allowlist", async () => {
    const args = argsWithRecipient(Keypair.generate().publicKey, {
      allowedRecipients: [],
    });
    try {
      await createOath(args);
      expect.fail("expected EmptyAllowlist revert");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("EmptyAllowlist");
    }
  });

  it("rejects an oath with a duplicate recipient", async () => {
    const recipient = Keypair.generate().publicKey;
    const args = argsWithRecipient(recipient, {
      allowedRecipients: [recipient, recipient],
    });
    try {
      await createOath(args);
      expect.fail("expected DuplicateAllowlistEntry revert");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("DuplicateAllowlistEntry");
    }
  });

  it("record_action: allows a zero-amount api call", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath } = await createOath(
      argsWithRecipient(recipient, {
        allowedActionTypes: [{ apiCall: {} }],
      }),
    );

    await program.methods
      .recordAction({
        actionType: { apiCall: {} } as any,
        recipient,
        domain: "",
        domainSet: "",
        amount: new BN(0),
      })
      .accounts({ agent: agent.publicKey, oath } as any)
      .signers([agent])
      .rpc();

    const a = await program.account.oath.fetch(oath);
    expect(a.actionCount).to.equal(1);
    expect(a.spent.toString()).to.equal("0");
  });

  it("record_action: reverts on a zero-amount payment", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath } = await createOath(argsWithRecipient(recipient));

    try {
      await program.methods
        .recordAction({
          actionType: { payment: {} } as any,
          recipient,
          domain: "",
          domainSet: "",
          amount: new BN(0),
        })
        .accounts({ agent: agent.publicKey, oath } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected ZeroAmount");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("ZeroAmount");
    }
  });

  it("rejects oath with expiry in the past", async () => {
    const args = argsWithRecipient(Keypair.generate().publicKey, {
      expiry: new BN(Math.floor(Date.now() / 1000) - 10),
    });
    try {
      await createOath(args);
      expect.fail("expected ExpiryInPast revert");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("ExpiryInPast");
    }
  });

  it("record_action: happy path increments counters", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath } = await createOath(argsWithRecipient(recipient));

    await program.methods
      .recordAction({
        actionType: { payment: {} } as any,
        recipient,
        domain: "",
        domainSet: "",
        amount: new BN(50_000_000),
      })
      .accounts({ agent: agent.publicKey, oath } as any)
      .signers([agent])
      .rpc();

    const a = await program.account.oath.fetch(oath);
    expect(a.actionCount).to.equal(1);
    expect(a.spent.toString()).to.equal("50000000");
  });

  it("record_action: reverts on scope violation (wrong action type)", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath } = await createOath(
      argsWithRecipient(recipient, {
        allowedActionTypes: [{ apiCall: {} }],
      }),
    );

    try {
      await program.methods
        .recordAction({
          actionType: { payment: {} } as any,
          recipient,
          domain: "",
          domainSet: "",
          amount: new BN(1),
        })
        .accounts({ agent: agent.publicKey, oath } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected UnauthorizedActionType");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("UnauthorizedActionType");
    }
  });

  it("record_action: reverts on recipient not in whitelist", async () => {
    const whitelisted = Keypair.generate().publicKey;
    const { oath } = await createOath(argsWithRecipient(whitelisted));

    try {
      await program.methods
        .recordAction({
          actionType: { payment: {} } as any,
          recipient: attacker.publicKey,
          domain: "",
          domainSet: "",
          amount: new BN(1_000),
        })
        .accounts({ agent: agent.publicKey, oath } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected RecipientNotAllowed");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("RecipientNotAllowed");
    }
  });

  it("record_action: reverts on per_tx_cap exceeded", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath } = await createOath(
      argsWithRecipient(recipient, {
        perTxCap: new BN(10_000_000),
        spendCap: new BN(100_000_000),
      }),
    );

    try {
      await program.methods
        .recordAction({
          actionType: { payment: {} } as any,
          recipient,
          domain: "",
          domainSet: "",
          amount: new BN(20_000_000),
        })
        .accounts({ agent: agent.publicKey, oath } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected PerTxCapExceeded");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("PerTxCapExceeded");
    }
  });

  it("record_action: reverts on cumulative spend_cap exceeded", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath } = await createOath(
      argsWithRecipient(recipient, {
        perTxCap: new BN(60_000_000),
        spendCap: new BN(100_000_000),
      }),
    );

    // First spend: 60 → ok (spent=60, cap=100).
    await program.methods
      .recordAction({
        actionType: { payment: {} } as any,
        recipient,
        domain: "",
        domainSet: "",
        amount: new BN(60_000_000),
      })
      .accounts({ agent: agent.publicKey, oath } as any)
      .signers([agent])
      .rpc();

    // Second spend: 60 → would push to 120, over the cap.
    try {
      await program.methods
        .recordAction({
          actionType: { payment: {} } as any,
          recipient,
          domain: "",
          domainSet: "",
          amount: new BN(60_000_000),
        })
        .accounts({ agent: agent.publicKey, oath } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected SpendCapExceeded");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("SpendCapExceeded");
    }
  });

  it("record_action: reverts after revocation", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath, vault } = await createOath(argsWithRecipient(recipient));

    await program.methods
      .revokeOath()
      .accounts({
        user: user.publicKey,
        oath,
        agent: agent.publicKey,
        stakeVault: vault,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([user])
      .rpc();

    try {
      await program.methods
        .recordAction({
          actionType: { payment: {} } as any,
          recipient,
          domain: "",
          domainSet: "",
          amount: new BN(1),
        })
        .accounts({ agent: agent.publicKey, oath } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected OathNotActive");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("OathNotActive");
    }
  });

  it("record_action: reverts after expiry", async () => {
    const recipient = Keypair.generate().publicKey;
    const now = Math.floor(Date.now() / 1000);
    const { oath } = await createOath(
      argsWithRecipient(recipient, { expiry: new BN(now + 2) }),
    );

    // Wait until the on-chain clock crosses the expiry. 3s buffer is
    // enough on localnet (slot time ~400ms).
    await new Promise((r) => setTimeout(r, 3500));

    try {
      await program.methods
        .recordAction({
          actionType: { payment: {} } as any,
          recipient,
          domain: "",
          domainSet: "",
          amount: new BN(1),
        })
        .accounts({ agent: agent.publicKey, oath } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected OathExpired");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("OathExpired");
    }
  });

  it("revoke_oath: only user can call; returns stake", async () => {
    const recipient = Keypair.generate().publicKey;
    const args = argsWithRecipient(recipient);
    const { oath, vault } = await createOath(args);

    const before = await provider.connection.getBalance(agent.publicKey);

    // Attacker cannot revoke.
    let attackerRevoked = false;
    try {
      await program.methods
        .revokeOath()
        .accounts({
          user: attacker.publicKey,
          oath,
          agent: agent.publicKey,
          stakeVault: vault,
          agentProfile: null,
          systemProgram: SystemProgram.programId,
        } as any)
        .signers([attacker])
        .rpc();
      attackerRevoked = true;
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("OathNotActive");
    }
    expect(attackerRevoked, "attacker should not be able to revoke").to.equal(false);

    // Real user can.
    await program.methods
      .revokeOath()
      .accounts({
        user: user.publicKey,
        oath,
        agent: agent.publicKey,
        stakeVault: vault,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([user])
      .rpc();

    const after = await provider.connection.getBalance(agent.publicKey);
    expect(after - before).to.equal(args.stakeAmount.toNumber());

    const oathAccount = await program.account.oath.fetch(oath);
    expect((oathAccount.status as any).revoked).to.not.be.undefined;
  });

  it("slash: happy path moves stake to user", async () => {
    const recipient = Keypair.generate().publicKey;
    const args = argsWithRecipient(recipient);
    const { oath, vault } = await createOath(args);

    const userBefore = await provider.connection.getBalance(user.publicKey);

    // A realistic slash proof is the 64-byte signature of a reverted
    // `record_action` tx. We simulate by signing a placeholder — the
    // program only verifies the oracle signed `oath_pda || sig`.
    const fakeViolationSig = new Uint8Array(64).fill(7);
    const ed25519Ix = buildOracleAttestationIx(
      oracle.secretKey,
      oath,
      fakeViolationSig,
    );

    const slashIx = await program.methods
      .slash({ violationTxSig: Array.from(fakeViolationSig) })
      .accounts({
        slasher: deployer.publicKey,
        oath,
        user: user.publicKey,
        stakeVault: vault,
        instructionsSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        config: configAddress,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .instruction();

    const tx = new Transaction().add(ed25519Ix).add(slashIx);
    await provider.sendAndConfirm(tx, [deployer]);

    const userAfter = await provider.connection.getBalance(user.publicKey);
    expect(userAfter - userBefore).to.equal(args.stakeAmount.toNumber());

    const oathAccount = await program.account.oath.fetch(oath);
    expect((oathAccount.status as any).slashed).to.not.be.undefined;
  });

  it("slash: rejects invalid proof", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath, vault } = await createOath(argsWithRecipient(recipient));

    // Sign with the WRONG key — attacker impersonating the oracle.
    const fakeViolationSig = new Uint8Array(64).fill(9);
    const forgedIx = Ed25519Program.createInstructionWithPrivateKey({
      privateKey: attacker.secretKey,
      message: Buffer.concat([oath.toBuffer(), Buffer.from(fakeViolationSig)]),
    });

    const slashIx = await program.methods
      .slash({ violationTxSig: Array.from(fakeViolationSig) })
      .accounts({
        slasher: deployer.publicKey,
        oath,
        user: user.publicKey,
        stakeVault: vault,
        instructionsSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        config: configAddress,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .instruction();

    const tx = new Transaction().add(forgedIx).add(slashIx);
    let slashed = false;
    try {
      await provider.sendAndConfirm(tx, [deployer]);
      slashed = true;
    } catch (err) {
      const code = errorCodeOf(err);
      if (code === "InvalidSlashProof") {
        return; // clean Anchor decode
      }
      // When the Ed25519 precompile signer != oracle the anchor
      // client sometimes surfaces this as a raw SendTransactionError
      // whose logs contain the error name. Fall back to a log search
      // so this test is resilient to anchor's error wrapping.
      const logs: string[] =
        (err as any)?.logs ?? (err as any)?.transactionLogs ?? [];
      const joined =
        logs.join("\n") + "\n" + String((err as any)?.message ?? err);
      expect(joined).to.match(/InvalidSlashProof/);
    }
    expect(slashed, "forged proof must not slash").to.equal(false);
  });

  it("record_action: enforces the committed domain set", async () => {
    const recipient = Keypair.generate().publicKey;
    const domainSet = ["api.example.com", "places.googleapis.com"].sort().join(",");
    const hash = Array.from(createHash("sha256").update(domainSet).digest());
    const { oath } = await createOath(
      argsWithRecipient(recipient, { allowedDomainsHash: hash }),
    );

    await program.methods
      .recordAction({
        actionType: { payment: {} } as any,
        recipient,
        domain: "api.example.com",
        domainSet,
        amount: new BN(1_000),
      })
      .accounts({ agent: agent.publicKey, oath } as any)
      .signers([agent])
      .rpc();

    try {
      await program.methods
        .recordAction({
          actionType: { payment: {} } as any,
          recipient,
          domain: "evil.example",
          domainSet,
          amount: new BN(1_000),
        })
        .accounts({ agent: agent.publicKey, oath } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected DomainNotAllowed");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("DomainNotAllowed");
    }
  });

  it("fulfill_oath: only user; returns stake", async () => {
    const recipient = Keypair.generate().publicKey;
    const args = argsWithRecipient(recipient);
    const { oath, vault } = await createOath(args);

    const before = await provider.connection.getBalance(agent.publicKey);

    await program.methods
      .fulfillOath()
      .accounts({
        user: user.publicKey,
        oath,
        agent: agent.publicKey,
        stakeVault: vault,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([user])
      .rpc();

    const after = await provider.connection.getBalance(agent.publicKey);
    expect(after - before).to.equal(args.stakeAmount.toNumber());

    const oathAccount = await program.account.oath.fetch(oath);
    expect((oathAccount.status as any).fulfilled).to.not.be.undefined;
  });

  // ---- v2 Protocol Hardening & Extensions ----

  it("create_oath: rejects empty action types and empty recipients", async () => {
    const recipient = Keypair.generate().publicKey;
    try {
      await createOath(argsWithRecipient(recipient, { allowedActionTypes: [] }));
      expect.fail("expected EmptyAllowlist");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("EmptyAllowlist");
    }

    try {
      await createOath(makeArgs({ allowedRecipients: [] }));
      expect.fail("expected EmptyAllowlist");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("EmptyAllowlist");
    }
  });

  it("record_action: rejects unauthorized signer with UnauthorizedSigner", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath } = await createOath(argsWithRecipient(recipient));

    try {
      await program.methods
        .recordAction({
          actionType: { payment: {} } as any,
          recipient,
          domain: "",
          domainSet: "",
          amount: new BN(10_000),
        })
        .accounts({ agent: attacker.publicKey, oath } as any)
        .signers([attacker])
        .rpc();
      expect.fail("expected UnauthorizedSigner");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("UnauthorizedSigner");
    }
  });

  it("record_action_with_domain: verifies SHA-256 Merkle proof on-chain", async () => {
    const recipient = Keypair.generate().publicKey;
    const domains = [
      "api.stripe.com",
      "places.googleapis.com",
      "api.jup.ag",
      "x402.oath.fi",
    ];
    const tree = buildDomainMerkleTree(domains);
    const { oath } = await createOath(
      argsWithRecipient(recipient, { allowedDomainsHash: tree.root }),
    );

    // Valid proof with mixed casing should pass (normalized on-chain).
    await program.methods
      .recordActionWithDomain({
        actionType: { payment: {} } as any,
        recipient,
        amount: new BN(25_000_000),
        domain: "  API.Jup.AG ",
        merkleProof: tree.getProof("api.jup.ag"),
      })
      .accounts({ agent: agent.publicKey, oath } as any)
      .signers([agent])
      .rpc();

    const updated = await program.account.oath.fetch(oath);
    expect(updated.actionCount).to.equal(1);
    expect(updated.spent.toString()).to.equal("25000000");

    // Non-whitelisted domain with another domain's proof must revert.
    try {
      await program.methods
        .recordActionWithDomain({
          actionType: { payment: {} } as any,
          recipient,
          amount: new BN(10_000_000),
          domain: "evil-drainer.xyz",
          merkleProof: tree.getProof("api.jup.ag"),
        })
        .accounts({ agent: agent.publicKey, oath } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected InvalidDomainProof");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("InvalidDomainProof");
    }
  });

  it("extend_oath: user raises caps, extends expiry, and appends recipient", async () => {
    const r1 = Keypair.generate().publicKey;
    const r2 = Keypair.generate().publicKey;
    const args = argsWithRecipient(r1, {
      spendCap: new BN(100_000_000),
      perTxCap: new BN(50_000_000),
    });
    const { oath } = await createOath(args);

    // Non-user cannot extend.
    try {
      await program.methods
        .extendOath({
          newExpiry: args.expiry.add(new BN(3600)),
          newSpendCap: null,
          newPerTxCap: null,
          additionalRecipients: [],
        })
        .accounts({ user: attacker.publicKey, oath } as any)
        .signers([attacker])
        .rpc();
      expect.fail("expected UnauthorizedSigner");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("UnauthorizedSigner");
    }

    // User extends expiry, raises spend/per-tx caps, adds r2.
    await program.methods
      .extendOath({
        newExpiry: args.expiry.add(new BN(7200)),
        newSpendCap: new BN(300_000_000),
        newPerTxCap: new BN(120_000_000),
        additionalRecipients: [r2],
      })
      .accounts({ user: user.publicKey, oath } as any)
      .signers([user])
      .rpc();

    const extended = await program.account.oath.fetch(oath);
    expect(extended.spendCap.toString()).to.equal("300000000");
    expect(extended.perTxCap.toString()).to.equal("120000000");
    expect(extended.allowedRecipients.map((p) => p.toBase58())).to.include(
      r2.toBase58(),
    );

    // Agent can now pay r2 with an amount above the old per-tx cap.
    await program.methods
      .recordAction({
        actionType: { payment: {} } as any,
        recipient: r2,
        domain: "",
        domainSet: "",
        amount: new BN(100_000_000),
      })
      .accounts({ agent: agent.publicKey, oath } as any)
      .signers([agent])
      .rpc();
  });

  it("delegate_oath: recursive sub-oaths enforce strict scope narrowing and max depth", async () => {
    const r1 = Keypair.generate().publicKey;
    const r2 = Keypair.generate().publicKey;
    const rOutside = Keypair.generate().publicKey;
    const sub1 = Keypair.generate();
    const sub2 = Keypair.generate();
    const sub3 = Keypair.generate();
    const sub4 = Keypair.generate();
    for (const kp of [sub1, sub2, sub3, sub4]) {
      await fund(kp.publicKey, 1);
    }

    const parentArgs = makeArgs({
      spendCap: new BN(200_000_000),
      perTxCap: new BN(60_000_000),
      allowedActionTypes: [{ payment: {} }, { apiCall: {} }],
      allowedRecipients: [r1, r2],
    });
    const { oath: parentOath } = await createOath(parentArgs);

    const deriveLink = (child: PublicKey) =>
      PublicKey.findProgramAddressSync(
        [Buffer.from("delegation"), child.toBuffer()],
        program.programId,
      )[0];

    // Rejects sub-oath with recipient outside parent whitelist.
    const badChildArgs = makeArgs({
      spendCap: new BN(50_000_000),
      perTxCap: new BN(25_000_000),
      stakeAmount: new BN(0.1 * LAMPORTS_PER_SOL),
      allowedActionTypes: [{ payment: {} }],
      allowedRecipients: [rOutside],
      expiry: parentArgs.expiry.sub(new BN(60)),
    });
    const { oath: badChild, vault: badVault } = deriveOathPdas(
      program.programId,
      agent.publicKey,
      sub1.publicKey,
      badChildArgs.oathId,
    );
    try {
      await program.methods
        .delegateOath(badChildArgs as any)
        .accounts({
          delegator: agent.publicKey,
          subAgent: sub1.publicKey,
          parentOath,
          parentDelegation: deriveLink(parentOath),
          childOath: badChild,
          childStakeVault: badVault,
          delegationLink: deriveLink(badChild),
          systemProgram: SystemProgram.programId,
        } as any)
        .signers([agent, sub1])
        .rpc();
      expect.fail("expected DelegationScopeExceeded");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("DelegationScopeExceeded");
    }

    // Happy path: depth 1 -> depth 2 -> depth 3 succeed; depth 4 reverts.
    const hop = async (
      delegatorKp: Keypair,
      subKp: Keypair,
      pOath: PublicKey,
      pLink: PublicKey | null,
      cap: number,
    ) => {
      const cArgs = makeArgs({
        spendCap: new BN(cap),
        perTxCap: new BN(Math.min(cap, 30_000_000)),
        stakeAmount: new BN(0.05 * LAMPORTS_PER_SOL),
        allowedActionTypes: [{ payment: {} }],
        allowedRecipients: [r1],
        expiry: parentArgs.expiry.sub(new BN(60)),
      });
      const { oath: cOath, vault: cVault } = deriveOathPdas(
        program.programId,
        delegatorKp.publicKey,
        subKp.publicKey,
        cArgs.oathId,
      );
      const cLink = deriveLink(cOath);
      await program.methods
        .delegateOath(cArgs as any)
        .accounts({
          delegator: delegatorKp.publicKey,
          subAgent: subKp.publicKey,
          parentOath: pOath,
          parentDelegation: pLink,
          childOath: cOath,
          childStakeVault: cVault,
          delegationLink: cLink,
          systemProgram: SystemProgram.programId,
        } as any)
        .signers([delegatorKp, subKp])
        .rpc();
      return { oath: cOath, link: cLink };
    };

    const d1 = await hop(agent, sub1, parentOath, deriveLink(parentOath), 100_000_000);
    expect((await program.account.oath.fetch(parentOath)).spent.toString()).to.equal(
      "100000000",
    );
    const link1 = await program.account.delegationLink.fetch(d1.link);
    expect(link1.depth).to.equal(1);
    expect(link1.parentOath.toBase58()).to.equal(parentOath.toBase58());

    // Sub-agent 1 records an action under its narrowed sub-oath.
    await program.methods
      .recordAction({
        actionType: { payment: {} } as any,
        recipient: r1,
        domain: "",
        domainSet: "",
        amount: new BN(15_000_000),
      })
      .accounts({ agent: sub1.publicKey, oath: d1.oath } as any)
      .signers([sub1])
      .rpc();

    const d2 = await hop(sub1, sub2, d1.oath, d1.link, 50_000_000);
    const d3 = await hop(sub2, sub3, d2.oath, d2.link, 25_000_000);
    expect((await program.account.delegationLink.fetch(d3.link)).depth).to.equal(3);

    // Passing the root's (uninitialized) link instead of the real parent link
    // must not reset the depth.
    try {
      await hop(sub3, sub4, d3.oath, deriveLink(parentOath), 10_000_000);
      expect.fail("expected ConstraintSeeds");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("ConstraintSeeds");
    }

    // Depth 4 must revert with DelegationDepthExceeded.
    try {
      await hop(sub3, sub4, d3.oath, d3.link, 10_000_000);
      expect.fail("expected DelegationDepthExceeded");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("DelegationDepthExceeded");
    }
  });

  it("register_agent: creates and updates on-chain AgentProfile PDA", async () => {
    const [agentProfile] = PublicKey.findProgramAddressSync(
      [Buffer.from("agent"), agent.publicKey.toBuffer()],
      program.programId,
    );

    await program.methods
      .registerAgent({
        name: "Oath Concierge v2",
        metadataUri: "https://oath.fi/agents/concierge-v2.json",
      })
      .accounts({
        authority: user.publicKey,
        agent: agent.publicKey,
        agentProfile,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([user, agent])
      .rpc();

    const prof = await program.account.agentProfile.fetch(agentProfile);
    expect(prof.name).to.equal("Oath Concierge v2");
    expect(prof.authority.toBase58()).to.equal(user.publicKey.toBase58());

    // Unauthorized authority cannot overwrite.
    try {
      await program.methods
        .registerAgent({
          name: "Hijacked",
          metadataUri: "https://evil.xyz",
        })
        .accounts({
          authority: attacker.publicKey,
          agent: agent.publicKey,
          agentProfile,
          systemProgram: SystemProgram.programId,
        } as any)
        .signers([attacker, agent])
        .rpc();
      expect.fail("expected UnauthorizedSigner");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("UnauthorizedSigner");
    }
  });

  it("close_oath: rejects active oath, reclaims rent on terminal oath", async () => {
    const recipient = Keypair.generate().publicKey;
    const { oath, vault } = await createOath(argsWithRecipient(recipient));

    // Active oath cannot be closed.
    try {
      await program.methods
        .closeOath()
        .accounts({
          user: user.publicKey,
          oath,
          stakeVault: vault,
        } as any)
        .signers([user])
        .rpc();
      expect.fail("expected OathNotTerminal");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("OathNotTerminal");
    }

    // Fulfill first, then close and verify rent returned + account gone.
    await program.methods
      .fulfillOath()
      .accounts({
        user: user.publicKey,
        oath,
        agent: agent.publicKey,
        stakeVault: vault,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([user])
      .rpc();

    // A donation to the drained vault must not block closing.
    await provider.sendAndConfirm(
      new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: deployer.publicKey,
          toPubkey: vault,
          lamports: 1_000_000,
        }),
      ),
      [deployer],
    );

    const userBefore = await provider.connection.getBalance(user.publicKey);
    await program.methods
      .closeOath()
      .accounts({
        user: user.publicKey,
        oath,
        stakeVault: vault,
      } as any)
      .signers([user])
      .rpc();

    const userAfter = await provider.connection.getBalance(user.publicKey);
    expect(userAfter).to.be.greaterThan(userBefore);
    expect(await provider.connection.getBalance(vault)).to.equal(0);
    const closed = await program.account.oath.fetchNullable(oath);
    expect(closed).to.be.null;
  });

  it("config + rotated oracle slash + keeper-fee expire_oath", async () => {
    const [configPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("config")],
      program.programId,
    );
    const rotatedOracle = Keypair.generate();
    const keeperFee = 50_000;

    await program.methods
      .initializeConfig({
        oraclePubkey: rotatedOracle.publicKey,
        keeperFeeLamports: new BN(keeperFee),
        minStakeLamports: new BN(10_000_000),
      })
      .accounts({
        authority: deployer.publicKey,
        config: configPda,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([deployer])
      .rpc();

    // Slash using the rotated oracle from ProtocolConfig.
    const recipient = Keypair.generate().publicKey;
    const { oath: slashTarget, vault: slashVault } = await createOath(
      argsWithRecipient(recipient),
    );
    const sigBytes = new Uint8Array(64).fill(42);
    const ed25519Ix = buildOracleAttestationIx(
      rotatedOracle.secretKey,
      slashTarget,
      sigBytes,
    );
    const slashIx = await program.methods
      .slash({ violationTxSig: Array.from(sigBytes) })
      .accounts({
        slasher: deployer.publicKey,
        oath: slashTarget,
        user: user.publicKey,
        stakeVault: slashVault,
        instructionsSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        config: configPda,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .instruction();
    await provider.sendAndConfirm(
      new Transaction().add(ed25519Ix).add(slashIx),
      [deployer],
    );
    const slashedAcc = await program.account.oath.fetch(slashTarget);
    expect((slashedAcc.status as any).slashed).to.not.be.undefined;

    // The retired default oracle is no longer trusted once config exists.
    const { oath: staleTarget, vault: staleVault } = await createOath(
      argsWithRecipient(recipient),
    );
    const staleIx = await program.methods
      .slash({ violationTxSig: Array.from(sigBytes) })
      .accounts({
        slasher: deployer.publicKey,
        oath: staleTarget,
        user: user.publicKey,
        stakeVault: staleVault,
        instructionsSysvar: SYSVAR_INSTRUCTIONS_PUBKEY,
        config: configPda,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .instruction();
    let staleSlashed = false;
    try {
      await provider.sendAndConfirm(
        new Transaction()
          .add(buildOracleAttestationIx(oracle.secretKey, staleTarget, sigBytes))
          .add(staleIx),
        [deployer],
      );
      staleSlashed = true;
    } catch (err) {
      expect(String((err as any)?.logs ?? err)).to.match(/InvalidSlashProof/);
    }
    expect(staleSlashed, "retired oracle must not slash").to.equal(false);

    // Expire oath with keeper fee paid to keeper.
    const now = Math.floor(Date.now() / 1000);
    const { oath: expOath, vault: expVault } = await createOath(
      argsWithRecipient(recipient, { expiry: new BN(now + 2) }),
    );
    await new Promise((r) => setTimeout(r, 3500));

    const keeper = Keypair.generate();
    await fund(keeper.publicKey, 0.1);
    const keeperBefore = await provider.connection.getBalance(keeper.publicKey);

    await program.methods
      .expireOath()
      .accounts({
        keeper: keeper.publicKey,
        oath: expOath,
        agent: agent.publicKey,
        stakeVault: expVault,
        config: configPda,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([keeper])
      .rpc();

    const keeperAfter = await provider.connection.getBalance(keeper.publicKey);
    // Keeper pays 5000 lamports tx fee and receives 50,000 lamports keeper fee -> net +45,000.
    expect(keeperAfter).to.be.greaterThan(keeperBefore);
    const expAcc = await program.account.oath.fetch(expOath);
    expect((expAcc.status as any).expired).to.not.be.undefined;
  });

  // ---- v2.1: ActionReceipts, Cascading Revocation, Atomic On-Chain Reputation ----

  it("record_action_with_receipt: mints immutable ActionReceipt PDA and rejects wrong seq", async () => {
    const recipient = Keypair.generate().publicKey;
    const tree = buildDomainMerkleTree(["api.jup.ag", "x402.oath.fi"]);
    const { oath } = await createOath(
      argsWithRecipient(recipient, { allowedDomainsHash: tree.root }),
    );

    const deriveReceipt = (seq: number) => {
      const seqBuf = Buffer.alloc(4);
      seqBuf.writeUInt32LE(seq, 0);
      return PublicKey.findProgramAddressSync(
        [Buffer.from("receipt"), oath.toBuffer(), seqBuf],
        program.programId,
      )[0];
    };

    // Wrong sequence (2 instead of 1) must revert.
    try {
      await program.methods
        .recordActionWithReceipt({
          expectedSeq: 2,
          actionType: { payment: {} } as any,
          recipient,
          amount: new BN(10_000_000),
          domain: "api.jup.ag",
          merkleProof: tree.getProof("api.jup.ag"),
        })
        .accounts({
          agent: agent.publicKey,
          oath,
          receipt: deriveReceipt(2),
          systemProgram: SystemProgram.programId,
        } as any)
        .signers([agent])
        .rpc();
      expect.fail("expected InvalidReceiptSequence");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("InvalidReceiptSequence");
    }

    // Correct sequence (1) mints immutable ActionReceipt PDA.
    const receipt1 = deriveReceipt(1);
    await program.methods
      .recordActionWithReceipt({
        expectedSeq: 1,
        actionType: { payment: {} } as any,
        recipient,
        amount: new BN(33_000_000),
        domain: "api.jup.ag",
        merkleProof: tree.getProof("api.jup.ag"),
      })
      .accounts({
        agent: agent.publicKey,
        oath,
        receipt: receipt1,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([agent])
      .rpc();

    const r = await program.account.actionReceipt.fetch(receipt1);
    expect(r.oath.toBase58()).to.equal(oath.toBase58());
    expect(r.seq).to.equal(1);
    expect(r.recipient.toBase58()).to.equal(recipient.toBase58());
    expect(r.amount.toString()).to.equal("33000000");
  });

  it("cascade_revoke_delegated: permissionless kill-switch propagates parent revocation to sub-oath", async () => {
    const r1 = Keypair.generate().publicKey;
    const subAgent = Keypair.generate();
    await fund(subAgent.publicKey, 1);

    const parentArgs = argsWithRecipient(r1);
    const { oath: parentOath, vault: parentVault } = await createOath(parentArgs);

    const childArgs = argsWithRecipient(r1, {
      spendCap: new BN(50_000_000),
      perTxCap: new BN(25_000_000),
      stakeAmount: new BN(0.1 * LAMPORTS_PER_SOL),
      expiry: parentArgs.expiry.sub(new BN(60)),
    });
    const { oath: childOath, vault: childVault } = deriveOathPdas(
      program.programId,
      agent.publicKey,
      subAgent.publicKey,
      childArgs.oathId,
    );
    const [delegationLink] = PublicKey.findProgramAddressSync(
      [Buffer.from("delegation"), childOath.toBuffer()],
      program.programId,
    );

    await program.methods
      .delegateOath(childArgs as any)
      .accounts({
        delegator: agent.publicKey,
        subAgent: subAgent.publicKey,
        parentOath,
        parentDelegation: PublicKey.findProgramAddressSync(
          [Buffer.from("delegation"), parentOath.toBuffer()],
          program.programId,
        )[0],
        childOath,
        childStakeVault: childVault,
        delegationLink,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([agent, subAgent])
      .rpc();

    // While parent is active, cascade revoke MUST revert.
    try {
      await program.methods
        .cascadeRevokeDelegated()
        .accounts({
          caller: attacker.publicKey,
          parentOath,
          childOath,
          delegationLink,
          agent: subAgent.publicKey,
          childStakeVault: childVault,
          systemProgram: SystemProgram.programId,
        } as any)
        .signers([attacker])
        .rpc();
      expect.fail("expected ParentOathStillActive");
    } catch (err) {
      expect(errorCodeOf(err)).to.equal("ParentOathStillActive");
    }

    // User revokes parent oath.
    await program.methods
      .revokeOath()
      .accounts({
        user: user.publicKey,
        oath: parentOath,
        agent: agent.publicKey,
        stakeVault: parentVault,
        agentProfile: null,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([user])
      .rpc();

    // Now anyone (even attacker/keeper) can cascade-revoke the child oath!
    const subBefore = await provider.connection.getBalance(subAgent.publicKey);
    await program.methods
      .cascadeRevokeDelegated()
      .accounts({
        caller: attacker.publicKey,
        parentOath,
        childOath,
        delegationLink,
        agent: subAgent.publicKey,
        childStakeVault: childVault,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([attacker])
      .rpc();

    const subAfter = await provider.connection.getBalance(subAgent.publicKey);
    expect(subAfter - subBefore).to.equal(childArgs.stakeAmount.toNumber());
    const childAcc = await program.account.oath.fetch(childOath);
    expect((childAcc.status as any).revoked).to.not.be.undefined;
  });

  it("atomic AgentProfile reputation counters update across create, fulfill, and revoke", async () => {
    const trackedAgent = Keypair.generate();
    await fund(trackedAgent.publicKey, 2);

    const [agentProfile] = PublicKey.findProgramAddressSync(
      [Buffer.from("agent"), trackedAgent.publicKey.toBuffer()],
      program.programId,
    );

    await program.methods
      .registerAgent({
        name: "Tracked Agent",
        metadataUri: "https://oath.fi/agents/tracked.json",
      })
      .accounts({
        authority: user.publicKey,
        agent: trackedAgent.publicKey,
        agentProfile,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([user, trackedAgent])
      .rpc();

    const r1 = Keypair.generate().publicKey;
    const args1 = argsWithRecipient(r1, {
      stakeAmount: new BN(0.1 * LAMPORTS_PER_SOL),
    });
    const { oath: o1, vault: v1 } = deriveOathPdas(
      program.programId,
      user.publicKey,
      trackedAgent.publicKey,
      args1.oathId,
    );

    await program.methods
      .createOath(args1 as any)
      .accounts({
        user: user.publicKey,
        agent: trackedAgent.publicKey,
        oath: o1,
        stakeVault: v1,
        agentProfile,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([user, trackedAgent])
      .rpc();

    await program.methods
      .recordAction({
        actionType: { payment: {} } as any,
        recipient: r1,
        domain: "",
        domainSet: "",
        amount: new BN(10_000_000),
      })
      .accounts({ agent: trackedAgent.publicKey, oath: o1 } as any)
      .signers([trackedAgent])
      .rpc();

    await program.methods
      .fulfillOath()
      .accounts({
        user: user.publicKey,
        oath: o1,
        agent: trackedAgent.publicKey,
        stakeVault: v1,
        agentProfile,
        systemProgram: SystemProgram.programId,
      } as any)
      .signers([user])
      .rpc();

    const prof = await program.account.agentProfile.fetch(agentProfile);
    expect(prof.oathsCreated.toNumber()).to.equal(1);
    expect(prof.oathsFulfilled.toNumber()).to.equal(1);
    expect(prof.totalActionsRecorded.toNumber()).to.equal(1);
    expect(prof.totalStakeLamports.toNumber()).to.equal(0.1 * LAMPORTS_PER_SOL);
  });
});
