import { createHash, hash as cryptoHash } from "node:crypto";

import { DOMAIN_LEAF_PREFIX } from "./constants.js";

const useOneShotHash = typeof cryptoHash === "function";

function sha256Buffer(buf: Uint8Array): Buffer {
  if (useOneShotHash) {
    return cryptoHash("sha256", buf, "buffer");
  }
  return createHash("sha256").update(buf).digest();
}

const PAIR_SCRATCH = Buffer.allocUnsafe(64);
const LEAF_PREFIX_LEN = DOMAIN_LEAF_PREFIX.length;

function hashNormalizedDomain(normalized: string): Buffer {
  const byteLen = Buffer.byteLength(normalized, "utf8");
  const buf = Buffer.allocUnsafe(LEAF_PREFIX_LEN + byteLen);
  buf.set(DOMAIN_LEAF_PREFIX, 0);
  buf.write(normalized, LEAF_PREFIX_LEN, byteLen, "utf8");
  return sha256Buffer(buf);
}

export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase();
}

export function domainLeaf(domain: string): Uint8Array {
  return hashNormalizedDomain(normalizeDomain(domain));
}

function hashSortedPair(a: Uint8Array, b: Uint8Array): Buffer {
  if (Buffer.compare(a, b) <= 0) {
    PAIR_SCRATCH.set(a, 0);
    PAIR_SCRATCH.set(b, 32);
  } else {
    PAIR_SCRATCH.set(b, 0);
    PAIR_SCRATCH.set(a, 32);
  }
  return sha256Buffer(PAIR_SCRATCH);
}

/**
 * Sorted-pair SHA-256 Merkle tree for domain allowlists.
 * Matches `programs/oath/src/merkle.rs` byte-for-byte.
 */
export class DomainMerkleTree {
  readonly domains: string[];
  private readonly domainIndex: Map<string, number>;
  private readonly layers: Uint8Array[][];

  constructor(domains: string[]) {
    const seen = new Set<string>();
    for (let i = 0; i < domains.length; i++) {
      const n = normalizeDomain(domains[i]!);
      if (n.length > 0) seen.add(n);
    }
    const normalized = Array.from(seen).sort();

    if (normalized.length === 0) {
      throw new Error("DomainMerkleTree requires at least one non-empty domain");
    }

    this.domains = normalized;
    const domainIndex = new Map<string, number>();
    const leaves = new Array<Uint8Array>(normalized.length);
    for (let i = 0; i < normalized.length; i++) {
      const d = normalized[i]!;
      domainIndex.set(d, i);
      leaves[i] = hashNormalizedDomain(d);
    }
    this.domainIndex = domainIndex;

    const layers: Uint8Array[][] = [leaves];

    while (layers[layers.length - 1]!.length > 1) {
      const prev = layers[layers.length - 1]!;
      const nextLen = (prev.length + 1) >> 1;
      const next = new Array<Uint8Array>(nextLen);
      let out = 0;
      for (let i = 0; i < prev.length; i += 2) {
        if (i + 1 < prev.length) {
          next[out++] = hashSortedPair(prev[i]!, prev[i + 1]!);
        } else {
          next[out++] = prev[i]!;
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
    return Buffer.from(this.layers[this.layers.length - 1]![0]!).toString("hex");
  }

  getProof(domain: string): Uint8Array[] {
    const target = normalizeDomain(domain);
    let idx = this.domainIndex.get(target);
    if (idx === undefined) {
      throw new Error(`Domain not in tree: ${domain}`);
    }

    const proof: Uint8Array[] = [];
    for (let level = 0; level < this.layers.length - 1; level++) {
      const layer = this.layers[level]!;
      const siblingIdx = idx ^ 1;
      if (siblingIdx < layer.length) {
        proof.push(new Uint8Array(layer[siblingIdx]!));
      }
      idx >>= 1;
    }
    return proof;
  }

  static verify(
    domain: string,
    proof: Uint8Array[],
    expectedRoot: Uint8Array,
  ): boolean {
    if (expectedRoot.length !== 32) return false;
    let computed: Uint8Array = hashNormalizedDomain(normalizeDomain(domain));
    for (let i = 0; i < proof.length; i++) {
      const sibling = proof[i]!;
      if (sibling.length !== 32) return false;
      computed = hashSortedPair(computed, sibling);
    }
    return Buffer.compare(computed, expectedRoot) === 0;
  }
}
