import type { OathAccountView, PurseView } from "@oath-protocol/sdk";
import { describe, expect, it } from "vitest";

import { effectiveStatus } from "../src/lib/chain";
import { spendable } from "../src/lib/terms-text";

const oath = { spendCap: 1_000_000n, spent: 4n } as OathAccountView;
const purse = (approved: bigint, balance: bigint) =>
  ({ approved, balance }) as PurseView;

describe("spendable", () => {
  it("is the least of approved, balance and what the oath leaves", () => {
    expect(spendable(oath, purse(50n, 90n), "Active")).toBe(50n);
    expect(spendable(oath, purse(90n, 50n), "Active")).toBe(50n);
    expect(spendable(oath, purse(9_000_000n, 9_000_000n), "Active")).toBe(
      999_996n,
    );
  });

  it("is zero once the oath has ended, whether or not the purse is still open", () => {
    for (const status of [
      "Revoked",
      "Expired",
      "Fulfilled",
      "Slashed",
      "Stopped",
    ] as const)
      expect(spendable(oath, purse(50n, 50n), status)).toBe(0n);
    expect(spendable(oath, null, "Revoked")).toBe(0n);
  });

  it("is zero with no purse", () => {
    expect(spendable(oath, null, "Active")).toBe(0n);
  });
});

describe("effectiveStatus", () => {
  const live = { status: "Active", expiry: 100 } as OathAccountView;

  it("goes by the date and by the oaths above, not only by what was written down", () => {
    expect(effectiveStatus(live, 99)).toBe("Active");
    expect(effectiveStatus(live, 100)).toBe("Expired");
    expect(effectiveStatus(live, 99, false)).toBe("Stopped");
  });

  it("keeps the reason an oath itself ended", () => {
    const ended = { ...live, status: "Revoked" } as OathAccountView;
    expect(effectiveStatus(ended, 200, false)).toBe("Revoked");
  });
});
