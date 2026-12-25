import {
  checkPayment,
  DomainMerkleTree,
  loadSpending,
  type Payment,
  PaymentRefused,
  payFromPurse,
  usdc,
} from "@oath-protocol/sdk";
import { type PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { DAY, World } from "../../../tests/program/world.js";

/** Repeatable randomness: the same seed gives the same scenarios. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SITES = ["a.example", "b.example", "c.example"];
const CHILD_SITES = ["a.example", "b.example"];
const STATES = [
  "live",
  "live",
  "live",
  "live",
  "past its end date",
  "revoked",
  "parent revoked",
] as const;

interface Scenario {
  state: (typeof STATES)[number];
  child: boolean;
  limited: boolean;
  spendCap: bigint;
  perTxCap: bigint;
  balance: bigint;
  approved: bigint;
  before: bigint;
  amount: bigint;
  /** Make the amount exactly what the purse holds, what it approved or what one payment may be, plus `over`. */
  edge: "balance" | "approved" | "each" | undefined;
  over: bigint;
  toThief: boolean;
  domain: string | undefined;
}

const EDGES = [
  "balance",
  "approved",
  "each",
  undefined,
  undefined,
  undefined,
] as const;

function draw(next: () => number, i: number): Scenario {
  const pick = <T>(items: readonly T[]) =>
    items[Math.floor(next() * items.length)]!;
  const cents = (max: number) => usdc(Math.floor(next() * max * 100) / 100);
  const spendCap = usdc(1 + Math.floor(next() * 20));
  const perTxCap = usdc(1 + Math.floor(next() * Number(spendCap / 1_000_000n)));
  const limited = next() < 0.4;
  const balance = cents(10);
  const approved = next() < 0.4 ? usdc(30) : cents(8);
  return {
    state: pick(STATES),
    child: next() < 0.4,
    limited,
    spendCap,
    perTxCap,
    balance,
    approved,
    before: cents(Number(spendCap / 4_000_000n)),
    amount: next() < 0.05 ? 0n : cents(8),
    edge: EDGES[i % EDGES.length],
    over: BigInt(Math.floor(i / EDGES.length) % 2),
    toThief: next() < 0.15,
    domain: limited ? pick([undefined, ...SITES, "evil.example"]) : undefined,
  };
}

/** Build the scenario on a fresh chain running the real program. */
async function build(s: Scenario) {
  const w = await World.start();
  const websites = s.limited ? SITES : undefined;
  const root = await w.createOath({
    spendCap: s.spendCap,
    perTxCap: s.perTxCap,
    websites,
    actionTypes: ["Payment", "Delegate"],
  });
  await w.fund(root, s.balance, s.approved);
  // A sub-oath takes its budget from the one above it, so only a plain oath has spent anything.
  const spent = [s.before, s.perTxCap, s.balance, s.approved].reduce((a, b) =>
    b < a ? b : a,
  );
  if (!s.child && spent > 0n) {
    await w.pay(
      root,
      spent,
      websites && {
        domain: SITES[0],
        merkleProof: new DomainMerkleTree(websites).getProof(SITES[0]!),
      },
    );
  }
  let oath: PublicKey = root;
  let signer = w.agent;
  let paying = websites;
  if (s.child) {
    const helper = w.wallet();
    paying = websites && CHILD_SITES;
    const made = await w.client.buildDelegateOathIx({
      delegator: w.agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: root,
      oathId: w.newId(),
      terms: w.terms({
        spendCap: s.spendCap / 2n || 1n,
        perTxCap: s.perTxCap / 2n || 1n,
        websites: paying,
      }),
      domainsProof:
        websites && new DomainMerkleTree(websites).narrow(CHILD_SITES).proof,
    });
    await w.client.send([made.ix], [w.agent, helper]);
    oath = made.oath;
    signer = helper;
  }
  if (s.state === "revoked") {
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [s.child ? w.agent : w.user], // a sub-oath is ended by whoever made it
    );
  }
  if (s.state === "parent revoked" && s.child) {
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(root))],
      [w.user],
    );
  }
  if (s.state === "past its end date") w.advance(2 * DAY);
  return { w, oath, signer, websites: paying };
}

describe("checkPayment against the real program", () => {
  it("allows exactly what the program allows, across random scenarios", async () => {
    const next = random(20261225);
    let allowed = 0;
    const refusals = new Set<string>();
    for (let i = 0; i < 240; i++) {
      const s = draw(next, i);
      const { w, oath, signer, websites } = await build(s);
      const spending = await loadSpending(w.client, oath, w.now);
      // Amounts right at an edge are where a check is most likely to be off by one.
      const edge = {
        balance: spending.purse?.balance,
        approved: spending.purse?.approved,
        each: spending.oath.perTxCap,
      };
      const base = s.edge && edge[s.edge];
      const payment: Payment = {
        recipient: s.toThief ? w.thief : w.shop,
        amount: base === undefined ? s.amount : base + s.over,
        domain: s.domain,
      };
      const verdict = checkPayment(spending, payment, websites);
      const label = `scenario ${i}: ${JSON.stringify(s, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`;

      const outcome = await payFromPurse({
        client: w.client,
        agent: signer,
        spending,
        payment,
        websites,
        skipCheck: true,
      }).then(
        () => "paid" as const,
        (err: unknown) => {
          if (!(err instanceof PaymentRefused)) throw err;
          return err;
        },
      );
      // A website the oath does not list cannot even be put to the program.
      expect(
        verdict.allowed,
        `${label}: check said ${verdict.allowed ? "allowed" : verdict.code}, program said ${outcome === "paid" ? "paid" : outcome.code}`,
      ).toBe(outcome === "paid");
      if (verdict.allowed) allowed++;
      else {
        refusals.add(verdict.code);
        expect(outcome, label).not.toBe("paid");
        expect((outcome as PaymentRefused).code, label).toBe(verdict.code);
      }
    }
    // The run has to have exercised both answers, and several reasons.
    expect(allowed).toBeGreaterThan(15);
    expect(refusals.size).toBeGreaterThan(4);
  }, 120_000);
});
