import { describe, expect, it } from "vitest";

import { canonicalDomainSet, domainInSet, hashDomainSet } from "@/lib/services/domain-set";

describe("domain set", () => {
  it("treats an empty list as an unconstrained zero hash", () => {
    expect(Array.from(hashDomainSet([]))).toEqual(Array(32).fill(0));
  });

  it("hashes the sorted join and recognizes a member", () => {
    const domains = ["places.googleapis.com", "api.example.com"];
    expect(canonicalDomainSet(domains)).toBe("api.example.com,places.googleapis.com");
    expect(hashDomainSet(domains)).toHaveLength(32);
    expect(domainInSet("api.example.com", domains)).toBe(true);
    expect(domainInSet("evil.example", domains)).toBe(false);
    expect(domainInSet("", domains)).toBe(false);
  });
});
