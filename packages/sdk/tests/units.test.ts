import {
  ACTION_TYPES,
  buildSlashMessage,
  derivePurse,
  deriveOathPda,
  errorCodeIn,
  formatUsdc,
  MIN_STAKE_LAMPORTS,
  OATH_IDL,
  oathTerms,
  purseSeed,
  statusAt,
  usdc,
} from "@oath-protocol/sdk";
import { Keypair } from "@solana/web3.js";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

describe("usdc", () => {
  it.each([
    ["0", 0n],
    ["1", 1_000_000n],
    ["12.50", 12_500_000n],
    ["0.000001", 1n],
    ["3.", undefined],
    [".5", undefined],
    ["-1", undefined],
    ["1e3", undefined],
    ["1.0000001", undefined],
    ["", undefined],
    [" 1", undefined],
    ["1,5", undefined],
  ])("reads %j as %s", (text, expected) => {
    if (expected === undefined)
      expect(() => usdc(text)).toThrow(/Not a USDC amount/);
    else expect(usdc(text)).toBe(expected);
  });

  it("takes numbers too, as long as they print as plain decimals", () => {
    expect(usdc(2.5)).toBe(2_500_000n);
    expect(() => usdc(1e-7)).toThrow();
  });

  it("is undone by formatUsdc, for every amount", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 15n }), (amount) => {
        const shown = formatUsdc(amount);
        expect(shown).toMatch(/^\$\d+\.\d{2,6}$/);
        expect(usdc(shown.slice(1))).toBe(amount);
      }),
    );
  });
});

describe("formatUsdc", () => {
  it.each([
    [0n, "$0.00"],
    [500_000n, "$0.50"],
    [5_000_000n, "$5.00"],
    [1_234_567n, "$1.234567"],
    [10_000n, "$0.01"],
    [1n, "$0.000001"],
    [123_456_789_000_000n, "$123456789.00"],
  ])("writes %s as %s", (amount, shown) => {
    expect(formatUsdc(amount)).toBe(shown);
  });
});

describe("oathTerms", () => {
  const base = {
    purpose: "Buy data",
    recipients: [Keypair.generate().publicKey],
    spendCap: usdc(20),
    perTxCap: usdc(5),
    stakeLamports: 10_000_000n,
    hours: 2,
  };

  it("turns readable terms into what the program stores", () => {
    const before = Math.floor(Date.now() / 1000);
    const terms = oathTerms(base);
    expect(terms.expiry).toBeGreaterThanOrEqual(before + 7200);
    expect(terms.expiry).toBeLessThanOrEqual(before + 7202);
    expect(terms.allowedActionTypes).toEqual(["Payment"]);
    expect(terms.allowedDomainsHash).toEqual(new Uint8Array(32));
    expect(terms.purposeHash).toHaveLength(32);
    expect(terms.purposeUri).toBe("");
  });

  it("hashes the purpose, so the same words give the same hash", () => {
    expect(oathTerms(base).purposeHash).toEqual(oathTerms(base).purposeHash);
    expect(oathTerms({ ...base, purpose: "Other" }).purposeHash).not.toEqual(
      oathTerms(base).purposeHash,
    );
  });

  it("limits websites by their order-independent root", () => {
    const a = oathTerms({ ...base, websites: ["a.com", "b.com", "c.com"] });
    const b = oathTerms({ ...base, websites: ["C.com", "a.com", "b.com "] });
    expect(a.allowedDomainsHash).not.toEqual(new Uint8Array(32));
    expect(a.allowedDomainsHash).toEqual(b.allowedDomainsHash);
  });

  it("treats an empty website list as no limit", () => {
    expect(oathTerms({ ...base, websites: [] }).allowedDomainsHash).toEqual(
      new Uint8Array(32),
    );
  });

  it("prefers an exact expiry to a number of hours", () => {
    expect(oathTerms({ ...base, expiry: 1_900_000_000 }).expiry).toBe(
      1_900_000_000,
    );
  });

  it("needs a way to know when it ends, and a stake the chain can hold", () => {
    const { hours: _, ...noEnd } = base;
    expect(() => oathTerms(noEnd)).toThrow(/hours or expiry/);
    expect(() =>
      oathTerms({ ...base, stakeLamports: MIN_STAKE_LAMPORTS - 1n }),
    ).toThrow(/at least/);
    expect(() =>
      oathTerms({ ...base, stakeLamports: MIN_STAKE_LAMPORTS }),
    ).not.toThrow();
  });
});

describe("statusAt", () => {
  it("never calls an oath active after its end date", () => {
    const oath = { status: "Active" as const, expiry: 1000 };
    expect(statusAt(oath, 999)).toBe("Active");
    expect(statusAt(oath, 1000)).toBe("Expired");
    expect(statusAt(oath, 5000)).toBe("Expired");
  });

  it("leaves every other status alone", () => {
    for (const status of [
      "Revoked",
      "Slashed",
      "Fulfilled",
      "Expired",
    ] as const) {
      expect(statusAt({ status, expiry: 1000 }, 0)).toBe(status);
    }
  });
});

describe("errorCodeIn", () => {
  it("names every error the program has, from either spelling of it", () => {
    for (const error of OATH_IDL.errors) {
      const name = error.name[0]!.toUpperCase() + error.name.slice(1);
      expect(
        errorCodeIn(`Error Code: ${name}. Error Number: ${error.code}.`),
      ).toBe(name);
      expect(
        errorCodeIn(
          `failed: custom program error: 0x${error.code.toString(16)}`,
        ),
      ).toBe(name);
    }
  });

  it("does not take one error's name for another that begins the same way", () => {
    expect(errorCodeIn("Error Code: OathExpired.")).toBe("OathExpired");
    expect(errorCodeIn("Error Code: OathExpiredAgain.")).toBeUndefined();
  });

  it("finds nothing in text that is not from the program", () => {
    expect(errorCodeIn("blockhash not found")).toBeUndefined();
    expect(errorCodeIn("custom program error: 0x1")).toBeUndefined();
  });

  it("has a distinct code for every error", () => {
    const codes = OATH_IDL.errors.map((e) => e.code);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe("addresses", () => {
  it("puts every oath of a user and agent at its own address", () => {
    const [user, agent] = [
      Keypair.generate().publicKey,
      Keypair.generate().publicKey,
    ];
    const one = deriveOathPda(user, agent, 1n)[0];
    expect(deriveOathPda(user, agent, 1n)[0].equals(one)).toBe(true);
    expect(deriveOathPda(user, agent, 2n)[0].equals(one)).toBe(false);
    expect(deriveOathPda(agent, user, 1n)[0].equals(one)).toBe(false);
  });

  it("works out the purse from the user and the oath alone", () => {
    const [user, oath] = [
      Keypair.generate().publicKey,
      Keypair.generate().publicKey,
    ];
    expect(derivePurse(user, oath).equals(derivePurse(user, oath))).toBe(true);
    expect(
      derivePurse(Keypair.generate().publicKey, oath).equals(
        derivePurse(user, oath),
      ),
    ).toBe(false);
    expect(purseSeed(oath)).toHaveLength(32);
  });
});

describe("buildSlashMessage", () => {
  it("is the oath, the amount and the evidence, after a fixed label", () => {
    const oath = Keypair.generate().publicKey;
    const evidenceHash = new Uint8Array(32).fill(7);
    const message = buildSlashMessage({ oath, amount: 258n, evidenceHash });
    expect(message.subarray(0, 13).toString()).toBe("oath:slash:v1");
    expect(message.subarray(13, 45)).toEqual(oath.toBuffer());
    expect([...message.subarray(45, 53)]).toEqual([2, 1, 0, 0, 0, 0, 0, 0]);
    expect(message.subarray(53)).toEqual(Buffer.from(evidenceHash));
    expect(() =>
      buildSlashMessage({ oath, amount: 1n, evidenceHash: new Uint8Array(31) }),
    ).toThrow(/32 bytes/);
  });
});

describe("action types", () => {
  it("are the ones the program knows", () => {
    const types = OATH_IDL.types as unknown as {
      name: string;
      type: { variants: { name: string }[] };
    }[];
    const known = types.find((t) => t.name === "ActionType")!;
    const variants = known.type.variants.map((v) => v.name);
    expect([...ACTION_TYPES].sort()).toEqual([...variants].sort());
  });
});
