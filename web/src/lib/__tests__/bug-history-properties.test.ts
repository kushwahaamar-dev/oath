import { describe, expect, it, vi } from "vitest";
import {
  canonicalDomainSet,
  domainInSet,
  hashDomainSet,
} from "@/lib/services/domain-set";
import { isSlashableScopeViolation } from "@/lib/services/slash-policy";
import { OathProposalSchema, NextActionSchema } from "@/lib/types";
import { _internal as proposeInternal } from "@/lib/gemini/propose-oath";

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

function randAlpha(rng: () => number, len: number): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < len; i++) {
    out += chars[randInt(rng, 0, chars.length - 1)]!;
  }
  return out;
}

describe("bug-history property tests (web)", () => {
  // Commit acfe16a: fix: enforce the domain set committed with the oath
  it("[acfe16a] domain-set canonicalization & hashing is permutation-invariant and zero iff empty", () => {
    const rng = makeRng(0xacfe16a);
    const zeroHex = "00".repeat(32);

    expect(Buffer.from(hashDomainSet([])).toString("hex")).toBe(zeroHex);
    expect(domainInSet("", ["api.example.com"])).toBe(false);

    for (let trial = 0; trial < 100; trial++) {
      const n = randInt(rng, 1, 12);
      const domains = Array.from(
        { length: n },
        () => `${randAlpha(rng, 4)}.${randAlpha(rng, 5)}.com`,
      );
      const shuffled = domains.slice().sort(() => rng() - 0.5);

      expect(canonicalDomainSet(domains)).toBe(canonicalDomainSet(shuffled));
      expect(Buffer.from(hashDomainSet(domains)).toString("hex")).toBe(
        Buffer.from(hashDomainSet(shuffled)).toString("hex"),
      );
      expect(Buffer.from(hashDomainSet(domains)).toString("hex")).not.toBe(
        zeroHex,
      );

      for (const d of domains) {
        expect(domainInSet(d, domains)).toBe(true);
      }
      expect(domainInSet(`unlisted-${trial}.invalid`, domains)).toBe(false);
    }
  });

  // Commit 42a651d: fix: reject empty allowlists and stop slashing non-scope failures
  it("[42a651d] isSlashableScopeViolation slashes ONLY true scope violations", () => {
    const scopeCodes = [
      "UnauthorizedActionType",
      "RecipientNotAllowed",
      "DomainNotAllowed",
    ];
    const nonScopeCodes = [
      "PerTxCapExceeded",
      "SpendCapExceeded",
      "OathExpired",
      "OathNotActive",
      "ZeroAmount",
      "DomainSetMismatch",
      "MathOverflow",
      "BlockhashNotFound",
      "",
      undefined,
    ];

    for (const code of scopeCodes) {
      expect(isSlashableScopeViolation(code)).toBe(true);
    }
    for (const code of nonScopeCodes) {
      expect(isSlashableScopeViolation(code)).toBe(false);
    }

    const rng = makeRng(0x42a651d);
    const scopeSet = new Set(scopeCodes);
    for (let trial = 0; trial < 200; trial++) {
      const randomCode = randAlpha(rng, randInt(rng, 1, 24));
      expect(isSlashableScopeViolation(randomCode)).toBe(
        scopeSet.has(randomCode),
      );
    }
  });

  // Commit 7db4621: fix: clamp stake to 0.05 SOL so devnet agent balance covers the tx
  it("[7db4621] fallback proposal stake stays in [0.02, 0.05] SOL and schema accepts clamped stakes", () => {
    const rng = makeRng(0x7db4621);
    for (let trial = 0; trial < 60; trial++) {
      const req = `Book ${randAlpha(rng, 6)} for $${randInt(rng, 5, 500)}`;
      const proposal = proposeInternal.FALLBACK_PROPOSAL(req);
      expect(proposal.stake_amount_sol).toBeGreaterThanOrEqual(0.02);
      expect(proposal.stake_amount_sol).toBeLessThanOrEqual(0.05);
      expect(proposal.per_tx_cap_usdc).toBeLessThanOrEqual(
        proposal.spend_cap_usdc,
      );
      expect(() => OathProposalSchema.parse(proposal)).not.toThrow();

      // Any clamped stake in [0.01, 0.05] parses; < 0.01 is rejected
      const clampedStake = 0.01 + rng() * 0.04;
      expect(
        OathProposalSchema.safeParse({
          ...proposal,
          stake_amount_sol: clampedStake,
        }).success,
      ).toBe(true);
      expect(
        OathProposalSchema.safeParse({
          ...proposal,
          stake_amount_sol: 0.009 * rng(),
        }).success,
      ).toBe(false);
    }
  });

  // Commit 64da145: fix: execute endpoint crashes silently on Gemini plan-next parse failure
  it("[64da145] planNextAction recovers cleanly from malformed/truncated Gemini JSON", async () => {
    const truncatedPayloads = [
      '{"kind": "book_restaurant", "rationale": "cut off',
      "",
      "not json at all",
      '{"kind": "unknown_kind"}',
      "{",
    ];

    vi.resetModules();
    vi.doMock("@/lib/gemini/client", () => ({
      STRUCTURED_CONFIG: {},
      getGemini: () => ({
        getGenerativeModel: () => ({
          generateContent: async () => ({
            response: {
              text: () =>
                truncatedPayloads[
                  Math.floor(Math.random() * truncatedPayloads.length)
                ]!,
            },
          }),
        }),
      }),
    }));

    const { planNextAction } = await import("@/lib/gemini/plan-next-action");
    const rng = makeRng(0x64da145);

    for (let trial = 0; trial < 30; trial++) {
      const perTxCap = randInt(rng, 20, 100);
      const price = randInt(rng, 5, 150);
      const hasResults = rng() < 0.7;

      const action = await planNextAction({
        oath: {
          purpose: `task-${trial}`,
          spend_cap_usdc: perTxCap * 2,
          per_tx_cap_usdc: perTxCap,
          spent_usdc: 0,
          allowed_action_types: ["Payment", "ApiCall"],
          allowed_recipients: ["11111111111111111111111111111111"],
        },
        history: [],
        search_results: hasResults
          ? [
              {
                name: "Place A",
                address: "123 Main",
                price_estimate_usdc: price,
                recipient_pubkey: "11111111111111111111111111111111",
              },
            ]
          : undefined,
      });

      expect(NextActionSchema.safeParse(action).success).toBe(true);
      if (!hasResults) {
        expect(action.kind).toBe("search_places");
      } else if (price > perTxCap) {
        expect(action.kind).toBe("abort");
      } else {
        expect(action.kind).toBe("book_restaurant");
      }
    }

    vi.doUnmock("@/lib/gemini/client");
  });
});
