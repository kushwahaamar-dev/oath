import { Program } from "@coral-xyz/anchor";
import {
  type ActionIntent,
  type ActionType,
  ACTION_TYPES,
  DEFAULT_PROGRAM_ID,
  DomainMerkleTree,
  derivePurse,
  errorCodeIn,
  OATH_IDL,
  type OathAccountView,
  type OathStatus,
  verifyActionScope,
} from "@oath-protocol/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Keypair, type PublicKey, Transaction } from "@solana/web3.js";
import BN from "bn.js";
import { FailedTransactionMetadata } from "litesvm";
import { beforeAll, describe, expect, it } from "vitest";

import { World } from "./program/world.js";

/**
 * Thousands of random oaths and actions, each judged twice: by the local
 * `verifyActionScope` and by the real program. The verdict and the error
 * name must match.
 */

const CASES = 3000;
const U64 = 2n ** 64n - 1n;
const STATUSES: OathStatus[] = [
  "Active",
  "Active",
  "Active",
  "Active",
  "Revoked",
  "Slashed",
  "Fulfilled",
  "Expired",
];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EDGES = [
  0n,
  1n,
  2n,
  3n,
  5n,
  1_000_000n,
  2n ** 32n,
  2n ** 53n - 1n,
  2n ** 53n,
  2n ** 53n + 1n,
  2n ** 63n - 1n,
  2n ** 63n,
  U64 - 1n,
  U64,
];

// Websites a list may hold, and spellings an agent may use for them. Some
// spellings differ only in case, spaces or characters outside ASCII.
const SITES = [
  "api.shop.example",
  "data.example.org",
  "x.io",
  "bücher.example",
  "İstanbul.example",
  "\u212a.example",
  "mixed.CASE.example",
  "a".repeat(63) + "." + "b".repeat(63) + "." + "c".repeat(63) + ".com",
  "日本語.example",
];
const PADS = ["", " ", "\t", "\n", "\u0085", "\ufeff", "\u00a0", "\u3000"];

const clamp = (n: bigint) => (n < 0n ? 0n : n > U64 ? U64 : n);

interface Case {
  oath: OathAccountView;
  /** The chain stores 64 bits; the view's number may not. */
  expiry: bigint;
  intent: ActionIntent;
  note: string;
}

describe("verifyActionScope against the program", () => {
  let w: World;
  let oathPda: PublicKey;
  let template: {
    lamports: number;
    size: number;
    bump: number;
    vaultBump: number;
  };
  let pool: PublicKey[];
  let purse: PublicKey;
  let purseData: Buffer;
  let coder: Program["coder"]["accounts"];

  beforeAll(async () => {
    w = await World.start();
    coder = new Program(
      { ...OATH_IDL, address: DEFAULT_PROGRAM_ID.toBase58() },
      { connection: w.connection },
    ).coder.accounts;
    oathPda = await w.fundedOath({ actionTypes: ["Payment", "ApiCall"] });
    const real = w.svm.getAccount(oathPda)!;
    const made = await w.oath(oathPda);
    template = {
      lamports: real.lamports,
      size: real.data.length,
      bump: made.bump,
      vaultBump: made.vaultBump,
    };
    purse = derivePurse(w.user.publicKey, oathPda);
    purseData = Buffer.from(w.svm.getAccount(purse)!.data);
    pool = [
      w.shop,
      w.thief,
      ...[1, 2, 3].map(() => Keypair.generate().publicKey),
    ];
    for (const key of pool.slice(2)) await w.give(key, 0n);
  });

  async function store(oath: OathAccountView, expiry: bigint) {
    const data = await coder.encode("oath", {
      user: oath.user,
      agent: oath.agent,
      oathId: new BN(1),
      purposeHash: Array.from(oath.purposeHash),
      purposeUri: "",
      spendCap: new BN(oath.spendCap.toString()),
      spent: new BN(oath.spent.toString()),
      perTxCap: new BN(oath.perTxCap.toString()),
      stakeAmount: new BN(oath.stakeAmount.toString()),
      stakeVault: oath.stakeVault,
      allowedActionTypes: oath.allowedActionTypes.map((t) => ({
        [t[0]!.toLowerCase() + t.slice(1)]: {},
      })),
      allowedRecipients: oath.allowedRecipients,
      allowedDomainsHash: Array.from(oath.allowedDomainsHash),
      expiry: new BN(expiry.toString()),
      createdAt: new BN(0),
      status: { [oath.status[0]!.toLowerCase() + oath.status.slice(1)]: {} },
      actionCount: 0,
      bump: oath.bump,
      vaultBump: oath.vaultBump,
    });
    const padded = Buffer.alloc(template.size);
    data.copy(padded);
    w.svm.setAccount(oathPda, {
      lamports: template.lamports,
      data: padded,
      owner: DEFAULT_PROGRAM_ID,
      executable: false,
    });
  }

  /** Let the purse hold and approve anything, so only the oath's rules decide. */
  function openPurse() {
    const data = Buffer.from(purseData);
    data.writeBigUInt64LE(U64, 64);
    data.writeBigUInt64LE(U64, 121);
    w.svm.setAccount(purse, {
      ...w.svm.getAccount(purse)!,
      data,
    });
  }

  function emptyRecipient(owner: PublicKey) {
    const ata = getAssociatedTokenAddressSync(w.usd, owner, true);
    const account = w.svm.getAccount(ata)!;
    const data = Buffer.from(account.data);
    data.writeBigUInt64LE(0n, 64);
    w.svm.setAccount(ata, { ...account, data });
  }

  function makeCase(r: () => number, viaPay: boolean): Case {
    const pick = <T>(items: readonly T[]) =>
      items[Math.floor(r() * items.length)]!;
    const big = () =>
      r() < 0.5
        ? pick(EDGES)
        : BigInt(Math.floor(r() * 1e12)) * BigInt(Math.floor(r() * 1e7));
    const spendCap = big();
    const perTxCap =
      r() < 0.6 ? clamp(spendCap - BigInt(Math.floor(r() * 3))) : big();
    const spent =
      r() < 0.85
        ? pick([
            0n,
            spendCap,
            clamp(spendCap - 1n),
            clamp(spendCap - perTxCap),
            spendCap / 2n,
          ])
        : big();
    const recipients = [...pool]
      .sort(() => r() - 0.5)
      .slice(0, 1 + Math.floor(r() * 3));
    const allowed = ACTION_TYPES.filter(() => r() < 0.6);
    if (r() < 0.85 && !allowed.includes("Payment")) allowed.push("Payment");

    const sites = [...SITES]
      .sort(() => r() - 0.5)
      .slice(0, 1 + Math.floor(r() * 4));
    const limited = r() < 0.5;
    const tree = limited ? new DomainMerkleTree(sites) : undefined;
    const expiry =
      BigInt(w.now) +
      pick([
        -3600n,
        -1n,
        0n,
        1n,
        2n,
        3600n,
        2n ** 40n,
        2n ** 53n - 1n,
        2n ** 62n,
        2n ** 63n - 1n,
      ]);

    const oath: OathAccountView = {
      oathPda,
      user: w.user.publicKey,
      agent: w.agent.publicKey,
      oathId: 1n,
      purposeHash: new Uint8Array(32),
      purposeUri: "",
      spendCap,
      spent,
      perTxCap,
      stakeAmount: 10_000_000n,
      stakeVault: Keypair.generate().publicKey,
      allowedActionTypes: allowed,
      allowedRecipients: recipients,
      allowedDomainsHash: tree?.root() ?? new Uint8Array(32),
      expiry: Number(expiry), // placeholder: the run reads it back from the chain
      createdAt: 0,
      status: pick(STATUSES),
      actionCount: 0,
      bump: template.bump,
      vaultBump: template.vaultBump,
    };

    const actionType: ActionType = viaPay ? "Payment" : pick(ACTION_TYPES);
    const recipient = r() < 0.8 ? pick(recipients) : pick(pool);
    const amount = clamp(
      pick([
        0n,
        1n,
        perTxCap,
        perTxCap + 1n,
        perTxCap - 1n,
        spendCap - spent,
        spendCap - spent + 1n,
        spendCap - spent - 1n,
        U64,
        U64 - spent,
        U64 - spent + 1n,
        big(),
        BigInt(Math.floor(r() * 10)),
      ]),
    );

    let domain: string | undefined;
    let proof: Uint8Array[] | undefined;
    const kind = r();
    if (kind < 0.12) domain = undefined;
    else if (kind < 0.2) domain = "";
    else if (kind < 0.3) domain = "x".repeat(pick([252, 253, 254, 300]));
    else if (kind < 0.35) domain = "é".repeat(pick([126, 127, 128]));
    else if (kind < 0.45) domain = "elsewhere.example";
    else {
      const site = pick(sites);
      const swapped = r() < 0.3 ? site.toUpperCase() : site;
      domain = pick(PADS) + swapped + pick(PADS);
    }
    if (tree && domain) {
      try {
        proof = tree.getProof(domain);
      } catch {
        proof = undefined;
      }
    }
    const shape = r();
    if (shape < 0.05) proof = (proof ?? []).slice(0, -1);
    else if (shape < 0.1)
      proof = [
        ...(proof ?? []),
        Uint8Array.from({ length: 32 }, () => Math.floor(r() * 256)),
      ];
    else if (shape < 0.13)
      proof = Array.from({ length: pick([16, 17, 20]) }, () =>
        Uint8Array.from({ length: 32 }, () => Math.floor(r() * 256)),
      );
    else if (shape < 0.16) proof = [...(proof ?? [])].reverse();
    else if (shape < 0.18) proof = [new Uint8Array(32)];

    return {
      oath,
      expiry,
      intent: { actionType, recipient, amount, domain, merkleProof: proof },
      note: JSON.stringify({ viaPay, domain, proofLen: proof?.length }),
    };
  }

  async function programVerdict(c: Case, viaPay: boolean) {
    const { intent } = c;
    const common = {
      agent: w.agent.publicKey,
      oath: oathPda,
      recipient: intent.recipient as PublicKey,
      amount: intent.amount,
      domain: intent.domain,
      merkleProof: intent.merkleProof,
    };
    const ix = viaPay
      ? await w.client.buildPayIx({ ...common, purse, mint: w.usd })
      : await w.client.buildRecordActionIx({
          ...common,
          actionType: intent.actionType,
        });
    const tx = new Transaction({
      feePayer: w.bank.publicKey,
      blockhash: w.svm.latestBlockhash(),
      lastValidBlockHeight: 0,
    }).add(ix);
    tx.sign(w.bank, w.agent);
    let result: ReturnType<typeof w.svm.sendTransaction>;
    try {
      result = w.svm.sendTransaction(tx);
    } catch (err) {
      if (/Transaction too large/.test(String(err)))
        return "too large" as const;
      throw err;
    }
    w.svm.expireBlockhash();
    if (result instanceof FailedTransactionMetadata) {
      const text = [result.err().toString(), ...result.meta().logs()].join(
        "\n",
      );
      return {
        allowed: false as const,
        code: errorCodeIn(text) ?? `other: ${text.slice(0, 900)}`,
      };
    }
    return { allowed: true as const, spent: (await w.oath(oathPda)).spent };
  }

  it("agrees with the program on the verdict and the error name", async () => {
    const started = Date.now();
    const r = rng(20261225);
    const mismatches: string[] = [];
    let tooLarge = 0;
    const seen = { allowed: 0, refused: new Map<string, number>() };

    for (let i = 0; i < CASES; i++) {
      const viaPay = i % 2 === 0;
      const c = makeCase(r, viaPay);
      await store(c.oath, c.expiry);
      if (viaPay) openPurse();
      const view = await w.oath(oathPda);
      const local = verifyActionScope(view, c.intent, w.now);
      const program = await programVerdict(c, viaPay);
      if (program === "too large") {
        tooLarge++;
        continue;
      }
      if (viaPay) emptyRecipient(c.intent.recipient as PublicKey);

      if (program.allowed) seen.allowed++;
      else
        seen.refused.set(
          program.code,
          (seen.refused.get(program.code) ?? 0) + 1,
        );

      const agree = local.allowed
        ? program.allowed &&
          program.spent === view.spendCap - local.remainingBudgetAfter
        : !program.allowed && program.code === local.code;
      if (!agree) {
        mismatches.push(
          `#${i} local=${local.allowed ? "allowed" : local.code} program=${program.allowed ? "allowed" : program.code} ${c.note}`,
        );
      }
    }

    const elapsed = Date.now() - started;
    console.log(
      `${CASES} cases in ${elapsed} ms; ${tooLarge} too big for a transaction; allowed ${seen.allowed}; refused`,
      Object.fromEntries(seen.refused),
    );
    expect(mismatches.slice(0, 15), `${mismatches.length} mismatches`).toEqual(
      [],
    );
    expect(elapsed).toBeLessThan(30_000);
    // The run is only worth something if it reaches every verdict.
    expect(tooLarge).toBeLessThan(CASES / 20);
    expect(seen.allowed).toBeGreaterThan(100);
    expect(seen.refused.size).toBeGreaterThanOrEqual(10);
  }, 30_000);
});
