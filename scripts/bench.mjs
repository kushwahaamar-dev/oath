import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";
import { DomainMerkleTree, verifyActionScope } from "../packages/sdk/dist/index.js";
import { planKeeperActions } from "../packages/keeper/dist/index.js";

const require = createRequire(new URL("../packages/sdk/package.json", import.meta.url));
const { Keypair } = require("@solana/web3.js");

function bench(name, fn, { warmup = 10, runs = 40 } = {}) {
  for (let i = 0; i < warmup; i++) fn();
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const p10 = times[Math.floor(times.length * 0.1)];
  const p90 = times[Math.floor(times.length * 0.9)];
  console.log(
    `${name.padEnd(42)} median=${median.toFixed(3)}ms  p10=${p10.toFixed(3)}ms  p90=${p90.toFixed(3)}ms  runs=${runs}`,
  );
  return { name, median, p10, p90, runs };
}

// 1. DomainMerkleTree workloads (2048 domains)
const N = 2048;
const domains = Array.from({ length: N }, (_, i) =>
  `API-${(i * 2654435761) >>> 0}.Service-${i % 37}.Example.COM`,
);

let tree;
bench(`DomainMerkleTree build (N=${N})`, () => {
  tree = new DomainMerkleTree(domains);
}, { warmup: 5, runs: 25 });

const root = tree.root();
let proofs;
bench(`DomainMerkleTree getProof x${N}`, () => {
  proofs = domains.map((d) => tree.getProof(d));
}, { warmup: 5, runs: 25 });

bench(`DomainMerkleTree verify x${N}`, () => {
  let ok = 0;
  for (let i = 0; i < N; i++) {
    if (DomainMerkleTree.verify(domains[i], proofs[i], root)) ok++;
  }
  if (ok !== N) throw new Error(`expected ${N} valid proofs, got ${ok}`);
}, { warmup: 5, runs: 25 });

// 2. verifyActionScope with Merkle proof (2048 calls)
const recipient = Keypair.generate().publicKey;
const oath = {
  oathPda: Keypair.generate().publicKey,
  user: Keypair.generate().publicKey,
  agent: Keypair.generate().publicKey,
  oathId: 1n,
  purposeHash: new Uint8Array(32),
  purposeUri: "https://example.com",
  spendCap: 10_000_000n,
  spent: 0n,
  perTxCap: 1_000_000n,
  stakeAmount: 100_000_000n,
  stakeVault: Keypair.generate().publicKey,
  allowedActionTypes: ["Payment", "ApiCall"],
  allowedRecipients: [
    Keypair.generate().publicKey,
    Keypair.generate().publicKey,
    Keypair.generate().publicKey,
    recipient,
  ],
  allowedDomainsHash: root,
  expiry: 2_000_000_000,
  createdAt: 1_700_000_000,
  status: "Active",
  actionCount: 0,
  bump: 255,
  vaultBump: 254,
};

bench(`verifyActionScope + Merkle x${N}`, () => {
  for (let i = 0; i < N; i++) {
    const res = verifyActionScope(
      oath,
      {
        actionType: "Payment",
        recipient,
        amount: 1000n,
        domain: domains[i],
        merkleProof: proofs[i],
      },
      1_700_000_100,
    );
    if (!res.allowed) throw new Error(`unexpected deny: ${res.reason}`);
  }
}, { warmup: 5, runs: 25 });

// 3. planKeeperActions (2000 oaths, 1000 delegations)
const oaths = [];
const delegations = [];
for (let i = 0; i < 2000; i++) {
  oaths.push({
    ...oath,
    oathPda: Keypair.generate().publicKey,
    status: i % 5 === 0 ? "Revoked" : "Active",
    expiry: i % 3 === 0 ? 1_600_000_000 : 2_000_000_000,
  });
}
for (let i = 0; i < 1000; i++) {
  delegations.push({
    delegationPda: Keypair.generate().publicKey,
    parentOath: oaths[i].oathPda,
    childOath: oaths[1000 + i].oathPda,
    delegator: oath.agent,
    subAgent: Keypair.generate().publicKey,
    depth: 1,
    createdAt: 1_700_000_000,
    bump: 255,
  });
}

bench("planKeeperActions (2000 oaths, 1000 del)", () => {
  const plan = planKeeperActions({ oaths, delegations, nowUnixSec: 1_700_000_100 });
  if (plan.expiredOaths.length === 0) throw new Error("expected expired");
}, { warmup: 5, runs: 30 });
