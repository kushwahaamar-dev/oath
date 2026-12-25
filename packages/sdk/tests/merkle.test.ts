import {
  DomainMerkleTree,
  domainLeaf,
  normalizeDomain,
} from "@oath-protocol/sdk";
import * as fc from "fast-check";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

const names = (n: number) =>
  Array.from({ length: n }, (_, i) => `site${i}.example`);
const sites = fc.uniqueArray(fc.stringMatching(/^[a-z]{1,8}\.(com|org|dev)$/), {
  minLength: 1,
  maxLength: 20,
});

describe("DomainMerkleTree", () => {
  it("needs at least one website", () => {
    expect(() => new DomainMerkleTree([])).toThrow(/at least one/);
    expect(() => new DomainMerkleTree(["", "  "])).toThrow(/at least one/);
  });

  it("makes the same root however the list is written", () => {
    const a = new DomainMerkleTree(["b.com", "a.com", "c.com"]);
    const b = new DomainMerkleTree([" C.COM", "a.com", "B.com", "a.com"]);
    expect(a.rootHex()).toBe(b.rootHex());
    expect(a.domains).toEqual(["a.com", "b.com", "c.com"]);
  });

  it("makes a single website's root its own leaf", () => {
    const tree = new DomainMerkleTree(["a.com"]);
    expect(Buffer.from(tree.root())).toEqual(Buffer.from(domainLeaf("a.com")));
    expect(tree.getProof("a.com")).toEqual([]);
    expect(DomainMerkleTree.verify("a.com", [], tree.root())).toBe(true);
  });

  it("proves every website on the list, whatever its size", () => {
    fc.assert(
      fc.property(sites, (domains) => {
        const tree = new DomainMerkleTree(domains);
        for (const d of domains) {
          expect(
            DomainMerkleTree.verify(d, tree.getProof(d), tree.root()),
          ).toBe(true);
        }
      }),
    );
  });

  it("proves no website that is not on the list", () => {
    fc.assert(
      fc.property(
        sites,
        fc.stringMatching(/^[a-z]{1,8}\.net$/),
        (domains, other) => {
          const tree = new DomainMerkleTree(domains);
          const proof = tree.getProof(domains[0]!);
          expect(DomainMerkleTree.verify(other, proof, tree.root())).toBe(
            false,
          );
          expect(() => tree.getProof(other)).toThrow(/not in tree/);
        },
      ),
    );
  });

  it("does not accept a proof for another root, or one that was changed", () => {
    const tree = new DomainMerkleTree(names(8));
    const other = new DomainMerkleTree(names(9));
    const proof = tree.getProof("site3.example");
    expect(DomainMerkleTree.verify("site3.example", proof, other.root())).toBe(
      false,
    );
    const tampered = proof.map((p) => Uint8Array.from(p));
    tampered[0]![0]! ^= 1;
    expect(
      DomainMerkleTree.verify("site3.example", tampered, tree.root()),
    ).toBe(false);
    expect(
      DomainMerkleTree.verify(
        "site3.example",
        [new Uint8Array(31)],
        tree.root(),
      ),
    ).toBe(false);
  });

  it("does not take a branch's hash for a website", () => {
    const tree = new DomainMerkleTree(names(4));
    const inner = tree.narrow(names(4).slice(0, 2)).root;
    // 64 bytes of two leaves joined are not a website that hashes to the branch.
    expect(
      DomainMerkleTree.verify(
        Buffer.from(inner).toString("hex"),
        [],
        tree.root(),
      ),
    ).toBe(false);
  });

  it("normalizes names the way the program does", () => {
    expect(normalizeDomain("  Shop.Example ")).toBe("shop.example");
    expect(Buffer.from(domainLeaf("SHOP.example"))).toEqual(
      Buffer.from(domainLeaf("shop.example")),
    );
  });
});

describe("narrow", () => {
  const tree = new DomainMerkleTree(names(8));
  const under = (
    narrowed: { root: Uint8Array; proof: Uint8Array[] },
    from: DomainMerkleTree,
  ) =>
    // The sub-oath's root must itself sit under the parent's root.
    Buffer.compare(foldUp(narrowed.root, narrowed.proof), from.root()) === 0;
  const foldUp = (node: Uint8Array, proof: Uint8Array[]) => {
    // Reuse verify by treating the node as a leaf: climbing is the same hashing.
    let current = node;
    for (const sibling of proof) {
      current = pair(current, sibling);
    }
    return current;
  };
  const pair = (a: Uint8Array, b: Uint8Array) => {
    const [lo, hi] = Buffer.compare(a, b) <= 0 ? [a, b] : [b, a];
    return new Uint8Array(sha(Buffer.concat([lo, hi])));
  };
  const sha = (data: Buffer) => createHash("sha256").update(data).digest();

  it("keeps all of them", () => {
    const all = tree.narrow(tree.domains);
    expect(Buffer.from(all.root)).toEqual(Buffer.from(tree.root()));
    expect(all.proof).toEqual([]);
  });

  it("keeps one of them, as that website's own leaf", () => {
    const one = tree.narrow(["site5.example"]);
    expect(Buffer.from(one.root)).toEqual(
      Buffer.from(domainLeaf("site5.example")),
    );
    expect(under(one, tree)).toBe(true);
  });

  it("keeps a group that shares a branch, under the parent's root", () => {
    const group = tree.narrow([
      "site4.example",
      "site5.example",
      "site6.example",
      "site7.example",
    ]);
    expect(under(group, tree)).toBe(true);
    const sub = new DomainMerkleTree([
      "site4.example",
      "site5.example",
      "site6.example",
      "site7.example",
    ]);
    expect(Buffer.from(group.root)).toEqual(Buffer.from(sub.root()));
  });

  it("refuses a group that cannot be one branch", () => {
    expect(() => tree.narrow(["site1.example", "site2.example"])).toThrow(
      /do not share a branch/,
    );
    expect(() => tree.narrow(["site0.example", "site7.example"])).toThrow(
      /do not share a branch/,
    );
  });

  it("refuses a website that was never on the list", () => {
    expect(() => tree.narrow(["nope.example"])).toThrow(/not in tree/);
  });

  it("gives a root that every website kept is provable under, and no other", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.nat(), (count, seed) => {
        const all = new DomainMerkleTree(names(count));
        const start = seed % count;
        for (const size of [1, 2, 4]) {
          const picked = all.domains.slice(start, start + size);
          let narrowed;
          try {
            narrowed = all.narrow(picked);
          } catch {
            continue;
          }
          const sub = new DomainMerkleTree(picked);
          expect(Buffer.from(narrowed.root)).toEqual(Buffer.from(sub.root()));
          expect(under(narrowed, all)).toBe(true);
          for (const d of picked) {
            expect(
              DomainMerkleTree.verify(d, sub.getProof(d), narrowed.root),
            ).toBe(true);
          }
          for (const d of all.domains.filter((x) => !picked.includes(x))) {
            expect(
              DomainMerkleTree.verify(d, all.getProof(d), narrowed.root),
            ).toBe(false);
          }
        }
      }),
    );
  });
});
