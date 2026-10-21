import { describe, expect, it } from "vitest";

import { isSlashableScopeViolation } from "@/lib/services/slash-policy";

describe("slash policy", () => {
  it("slashes only scope breaches", () => {
    expect(isSlashableScopeViolation("UnauthorizedActionType")).toBe(true);
    expect(isSlashableScopeViolation("RecipientNotAllowed")).toBe(true);
    expect(isSlashableScopeViolation("DomainNotAllowed")).toBe(true);
  });

  it("leaves stake in place for cap, expiry, and unknown failures", () => {
    expect(isSlashableScopeViolation("PerTxCapExceeded")).toBe(false);
    expect(isSlashableScopeViolation("SpendCapExceeded")).toBe(false);
    expect(isSlashableScopeViolation("OathExpired")).toBe(false);
    expect(isSlashableScopeViolation("OathNotActive")).toBe(false);
    expect(isSlashableScopeViolation("ZeroAmount")).toBe(false);
    expect(isSlashableScopeViolation(undefined)).toBe(false);
  });
});
