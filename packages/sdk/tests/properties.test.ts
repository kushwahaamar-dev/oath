import { describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import {
  DomainMerkleTree,
  verifyActionScope,
  type ActionType,
  type OathAccountView,
} from "../src/index.js";

/** Deterministic Mulberry32 PRNG for repeatable property-based tests. */
function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function randDomain(rng: () => number): string {
  const labels = randInt(rng, 2, 4);
  const parts: string[] = [];
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < labels; i++) {
    const len = randInt(rng, 2, 8);
    let label = "";
    for (let j = 0; j < len; j++) {
      label += chars[randInt(rng, 0, chars.length - 1)]!;
    }
    parts.push(label);
  }
  return parts.join(".");
}

function perturbCaseAndSpace(rng: () => number, domain: string): string {
  let out = "";
  for (const ch of domain) {
    out += rng() < 0.5 ? ch.toUpperCase() : ch.toLowerCase();
  }
  const padL = " ".repeat(randInt(rng, 0, 2));
  const padR = " ".repeat(randInt(rng, 0, 2));
  return padL + out + padR;
}

function makeBaseOath(overrides: Partial<OathAccountView> = {}): OathAccountView {
  const recipient = Keypair.generate().publicKey;
  return {
    oathPda: Keypair.generate().publicKey,
    user: Keypair.generate().publicKey,
    agent: Keypair.generate().publicKey,
    oathId: 1n,
    purposeHash: new Uint8Array(32),
    purposeUri: "https://example.com/oath",
    spendCap: 1_000_000n,
    spent: 0n,
    perTxCap: 250_000n,
    stakeAmount: 50_000_000n,
    stakeVault: Keypair.generate().publicKey,
    allowedActionTypes: [
      "Payment",
      "DataRead",
      "ApiCall",
      "TokenTransfer",
      "Signature",
      "MultimodalInput",
    ],
    allowedRecipients: [recipient],
    allowedDomainsHash: new Uint8Array(32),
    expiry: 2_000_000_000,
    createdAt: 1_700_000_000,
    status: "Active",
    actionCount: 0,
    bump: 255,
    vaultBump: 254,
    ...overrides,
  };
}

const ALL_ACTION_TYPES: ActionType[] = [
  "Payment",
  "DataRead",
  "ApiCall",
  "TokenTransfer",
  "Signature",
  "MultimodalInput",
];
const VALUE_MOVING = new Set<ActionType>(["Payment", "TokenTransfer"]);

describe("bug-history & invariant property tests (@oath-protocol/sdk)", () => {
  // Commit acfe16a: fix: enforce the domain set committed with the oath
  it("[acfe16a] DomainMerkleTree is permutation/case/duplicate invariant and rejects out-of-set domains", () => {
    const rng = makeRng(0xacfe16a);
    for (let trial = 0; trial < 80; trial++) {
      const size = randInt(rng, 1, 24);
      const raw = Array.from({ length: size }, () => randDomain(rng));
      const perturbed = raw
        .flatMap((d) => [perturbCaseAndSpace(rng, d), perturbCaseAndSpace(rng, d)])
        .sort(() => rng() - 0.5);

      const treeA = new DomainMerkleTree(raw);
      const treeB = new DomainMerkleTree(perturbed);
      expect(treeA.rootHex()).toBe(treeB.rootHex());
      expect(treeA.domains).toEqual(treeB.domains);

      const root = treeA.root();
      for (const d of raw) {
        const query = perturbCaseAndSpace(rng, d);
        const proof = treeA.getProof(query);
        expect(DomainMerkleTree.verify(query, proof, root)).toBe(true);

        // Mutating any proof byte must invalidate verification
        if (proof.length > 0) {
          const badProof = proof.map((p) => new Uint8Array(p));
          badProof[0]![0]! ^= 0xff;
          expect(DomainMerkleTree.verify(query, badProof, root)).toBe(false);
        }
      }

      // Out-of-set domain must never verify against any valid proof
      const outsider = `outsider-${trial}.invalid`;
      const sampleProof = treeA.getProof(raw[0]!);
      expect(DomainMerkleTree.verify(outsider, sampleProof, root)).toBe(false);
    }
  });

  // Commit 42a651d: fix: reject empty allowlists
  it("[42a651d] DomainMerkleTree always rejects empty or whitespace-only domain lists", () => {
    const rng = makeRng(0x42a651d);
    for (let trial = 0; trial < 40; trial++) {
      const len = randInt(rng, 0, 8);
      const blanks = Array.from({ length: len }, () =>
        " \t\n".repeat(randInt(rng, 0, 3)),
      );
      expect(() => new DomainMerkleTree(blanks)).toThrow();
    }
  });

  // Commit 49a7b64: fix: allow zero-amount reads and API calls + INV-3 negative amount fix
  it("[49a7b64 + INV-3] zero-amount allowed iff non-value-moving; negative amount always rejected", () => {
    const rng = makeRng(0x49a7b64);
    for (let trial = 0; trial < 150; trial++) {
      const oath = makeBaseOath();
      const recipient = oath.allowedRecipients[0]!;
      const actionType =
        ALL_ACTION_TYPES[randInt(rng, 0, ALL_ACTION_TYPES.length - 1)]!;
      const kind = randInt(rng, 0, 2);
      const amount =
        kind === 0
          ? 0n
          : kind === 1
            ? -BigInt(randInt(rng, 1, 100_000))
            : BigInt(randInt(rng, 1, Number(oath.perTxCap)));

      const res = verifyActionScope(
        oath,
        { actionType, recipient, amount },
        oath.createdAt + 10,
      );

      if (amount < 0n) {
        expect(res.allowed).toBe(false);
        if (!res.allowed) expect(res.code).toBe("ZeroAmount");
      } else if (amount === 0n && VALUE_MOVING.has(actionType)) {
        expect(res.allowed).toBe(false);
        if (!res.allowed) expect(res.code).toBe("ZeroAmount");
      } else {
        expect(res.allowed).toBe(true);
        if (res.allowed) {
          expect(res.remainingBudgetAfter).toBe(oath.spendCap - oath.spent - amount);
          expect(res.remainingBudgetAfter).toBeLessThanOrEqual(oath.spendCap - oath.spent);
        }
      }
    }
  });

  // Commit acfe16a + INV-4: committed domain allowlist cannot be bypassed by omitting domain
  it("[acfe16a + INV-4] non-zero allowedDomainsHash rejects missing/empty/unproven domains", () => {
    const rng = makeRng(0x1404);
    for (let trial = 0; trial < 60; trial++) {
      const domains = Array.from({ length: randInt(rng, 1, 8) }, () =>
        randDomain(rng),
      );
      const tree = new DomainMerkleTree(domains);
      const oath = makeBaseOath({ allowedDomainsHash: tree.root() });
      const recipient = oath.allowedRecipients[0]!;
      const now = oath.createdAt + 10;

      // Omitting domain must fail closed
      const omitted = verifyActionScope(
        oath,
        { actionType: "ApiCall", recipient, amount: 0n },
        now,
      );
      expect(omitted.allowed).toBe(false);
      if (!omitted.allowed) expect(omitted.code).toBe("InvalidDomainProof");

      // Empty/whitespace domain must fail closed
      const blank = verifyActionScope(
        oath,
        { actionType: "ApiCall", recipient, amount: 0n, domain: "   ", merkleProof: [] },
        now,
      );
      expect(blank.allowed).toBe(false);
      if (!blank.allowed) expect(blank.code).toBe("InvalidDomainProof");

      // Valid domain + valid proof must succeed
      const chosen = domains[randInt(rng, 0, domains.length - 1)]!;
      const ok = verifyActionScope(
        oath,
        {
          actionType: "ApiCall",
          recipient,
          amount: 0n,
          domain: perturbCaseAndSpace(rng, chosen),
          merkleProof: tree.getProof(chosen),
        },
        now,
      );
      expect(ok.allowed).toBe(true);
    }
  });
});
