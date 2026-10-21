import { createHash } from "node:crypto";

/** Preimage stored as `allowed_domains_hash`. Empty list commits to no domain constraint. */
export function canonicalDomainSet(domains: string[]): string {
  return domains.slice().sort().join(",");
}

export function hashDomainSet(domains: string[]): Uint8Array {
  if (domains.length === 0) return new Uint8Array(32);
  return new Uint8Array(
    createHash("sha256").update(canonicalDomainSet(domains)).digest(),
  );
}

export function domainInSet(domain: string, domains: string[]): boolean {
  return domain.length > 0 && domains.includes(domain);
}
