import { createHash } from "node:crypto";

import { DOMAIN_LEAF_PREFIX } from "./constants.js";

function sha256(...chunks: Uint8Array[]): Uint8Array {
  const hash = createHash("sha256");
  for (const chunk of chunks) {
    hash.update(chunk);
  }
  return new Uint8Array(hash.digest());
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = a[i]! - b[i]!;
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
}

export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase();
}

export function domainLeaf(domain: string): Uint8Array {
  return sha256(
    DOMAIN_LEAF_PREFIX,
    Buffer.from(normalizeDomain(domain), "utf8"),
  );
}

function hashSortedPair(a: Uint8Array, b: Uint8Array): Uint8Array {
  return compareBytes(a, b) <= 0 ? sha256(a, b) : sha256(b, a);
}

/**
 * Sorted-pair SHA-256 Merkle tree for domain allowlists.
 * Matches `programs/oath/src/merkle.rs` byte-for-byte.
 */
export class DomainMerkleTree {
  readonly domains: string[];
  private readonly layers: Uint8Array[][];

  constructor(domains: string[]) {
    const normalized = Array.from(
      new Set(domains.map(normalizeDomain).filter((d) => d.length > 0)),
    ).sort();

    if (normalized.length === 0) {
      throw new Error("DomainMerkleTree requires at least one non-empty domain");
    }

    this.domains = normalized;
    const leaves = normalized.map((d) => domainLeaf(d));
    const layers: Uint8Array[][] = [leaves];

    while (layers[layers.length - 1]!.length > 1) {
      const prev = layers[layers.length - 1]!;
      const next: Uint8Array[] = [];
      for (let i = 0; i < prev.length; i += 2) {
        if (i + 1 < prev.length) {
          next.push(hashSortedPair(prev[i]!, prev[i + 1]!));
        } else {
          next.push(prev[i]!);
        }
      }
      layers.push(next);
    }

    this.layers = layers;
  }

  root(): Uint8Array {
    return new Uint8Array(this.layers[this.layers.length - 1]![0]!);
  }

  rootHex(): string {
    return Buffer.from(this.root()).toString("hex");
  }

  getProof(domain: string): Uint8Array[] {
    const target = normalizeDomain(domain);
    let idx = this.domains.indexOf(target);
    if (idx === -1) {
      throw new Error(`Domain not in tree: ${domain}`);
    }

    const proof: Uint8Array[] = [];
    for (let level = 0; level < this.layers.length - 1; level++) {
      const layer = this.layers[level]!;
      const siblingIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
      if (siblingIdx < layer.length) {
        proof.push(new Uint8Array(layer[siblingIdx]!));
      }
      idx = Math.floor(idx / 2);
    }
    return proof;
  }

  static verify(
    domain: string,
    proof: Uint8Array[],
    expectedRoot: Uint8Array,
  ): boolean {
    if (expectedRoot.length !== 32) return false;
    let computed = domainLeaf(domain);
    for (const sibling of proof) {
      if (sibling.length !== 32) return false;
      computed = hashSortedPair(computed, sibling);
    }
    return compareBytes(computed, expectedRoot) === 0;
  }
}
