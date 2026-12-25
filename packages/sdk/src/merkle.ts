import { sha256 } from "@noble/hashes/sha2";

import { DOMAIN_LEAF_PREFIX } from "./constants.js";

// The program trims Unicode white space and lowercases ASCII letters only.
// JavaScript's `trim` also strips U+FEFF but not U+0085, and `toLowerCase`
// changes letters like "K" (Kelvin sign) and "İ", so neither can be used.
const SPACE =
  "\\t-\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const TRIM = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, "g");

export function normalizeDomain(domain: string): string {
  return domain.replace(TRIM, "").replace(/[A-Z]/g, (c) => c.toLowerCase());
}

export function domainLeaf(domain: string): Uint8Array {
  return hashNormalized(normalizeDomain(domain));
}

function hashNormalized(domain: string): Uint8Array {
  return sha256(Buffer.concat([DOMAIN_LEAF_PREFIX, Buffer.from(domain)]));
}

function hashPair(a: Uint8Array, b: Uint8Array): Uint8Array {
  return sha256(Buffer.concat(Buffer.compare(a, b) <= 0 ? [a, b] : [b, a]));
}

/**
 * Sorted-pair SHA-256 Merkle tree over a set of websites.
 * Matches `programs/oath/src/merkle.rs` byte for byte.
 */
export class DomainMerkleTree {
  readonly domains: string[];
  private readonly index: Map<string, number>;
  private readonly layers: Uint8Array[][];

  constructor(domains: readonly string[]) {
    this.domains = [
      ...new Set(domains.map(normalizeDomain).filter(Boolean)),
    ].sort();
    if (this.domains.length === 0) {
      throw new Error(
        "DomainMerkleTree requires at least one non-empty domain",
      );
    }
    this.index = new Map(this.domains.map((d, i) => [d, i]));
    this.layers = [this.domains.map(hashNormalized)];
    for (
      let prev = this.layers[0]!;
      prev.length > 1;
      prev = this.layers.at(-1)!
    ) {
      const next: Uint8Array[] = [];
      for (let i = 0; i < prev.length; i += 2) {
        next.push(
          i + 1 < prev.length ? hashPair(prev[i]!, prev[i + 1]!) : prev[i]!,
        );
      }
      this.layers.push(next);
    }
  }

  root(): Uint8Array {
    return Uint8Array.from(this.layers.at(-1)![0]!);
  }

  rootHex(): string {
    return Buffer.from(this.root()).toString("hex");
  }

  getProof(domain: string): Uint8Array[] {
    const i = this.index.get(normalizeDomain(domain));
    if (i === undefined) throw new Error(`Domain not in tree: ${domain}`);
    return this.proofFrom(0, i);
  }

  /**
   * Narrow to some of these websites for a sub-oath. Returns the root the
   * sub-oath commits to and the proof that it sits under this one.
   *
   * Works for all of them, for any single one, and for groups that share a
   * branch of the tree. Other groups throw, because one hash cannot stand for
   * them; give the sub-agent one oath per website instead.
   */
  narrow(domains: readonly string[]): {
    root: Uint8Array;
    proof: Uint8Array[];
  } {
    const picked = [...new Set(domains.map(normalizeDomain))].map((d) => {
      const i = this.index.get(d);
      if (i === undefined) throw new Error(`Domain not in tree: ${d}`);
      return i;
    });
    const first = Math.min(...picked);
    const last = Math.max(...picked);
    for (let level = 0; level < this.layers.length; level++) {
      const node = first >> level;
      const from = node << level;
      const to = Math.min((node + 1) << level, this.domains.length) - 1;
      if (from === first && to === last && picked.length === to - from + 1) {
        return {
          root: Uint8Array.from(this.layers[level]![node]!),
          proof: this.proofFrom(level, node),
        };
      }
    }
    throw new Error(
      `These websites do not share a branch of the tree: ${domains.join(", ")}`,
    );
  }

  private proofFrom(level: number, node: number): Uint8Array[] {
    const proof: Uint8Array[] = [];
    for (; level < this.layers.length - 1; level++, node >>= 1) {
      const sibling = this.layers[level]![node ^ 1];
      if (sibling) proof.push(Uint8Array.from(sibling));
    }
    return proof;
  }

  static verify(
    domain: string,
    proof: Uint8Array[],
    root: Uint8Array,
  ): boolean {
    let node = domainLeaf(domain);
    for (const sibling of proof) {
      if (sibling.length !== 32) return false;
      node = hashPair(node, sibling);
    }
    return Buffer.compare(node, root) === 0;
  }
}
