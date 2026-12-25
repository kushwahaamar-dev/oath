import { deriveOathPda, usdc } from "@oath-protocol/sdk";
import type { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { DAY, HOUR, World } from "./world.js";

/** Small seeded generator, so a failing run can be repeated. */
function random(seed: number) {
  let s = seed >>> 0;
  return (below: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * below);
  };
}

/** What we believe about one oath, worked out without looking at the chain. */
interface Model {
  address: PublicKey;
  agent: Keypair;
  parent?: Model;
  depth: number;
  cap: bigint;
  perTx: bigint;
  used: bigint;
  expiry: number;
  ended: boolean;
  returned: bigint;
}

const alive = (o: Model, now: number): boolean =>
  !over(o, now) && (!o.parent || alive(o.parent, now));
const over = (o: Model, now: number) => o.ended || now >= o.expiry;

/**
 * Take many random steps as a user, agents, sub-agents and a thief. After each
 * one, the program's answer must match the model, and the shop must hold
 * exactly the payments the model allowed.
 */
async function play(seed: number, steps: number) {
  const w = await World.start();
  const pick = random(seed);
  const dollars = () => BigInt(pick(700)) * 10_000n;
  const some = <T>(items: T[]) => items[pick(items.length)]!;
  const seen = { paid: 0, refused: 0, delegated: 0, settled: 0 };

  const root: Model = {
    address: await w.createOath({ actionTypes: ["Payment", "Delegate"] }),
    agent: w.agent,
    depth: 0,
    cap: usdc(20),
    perTx: usdc(5),
    used: 0n,
    expiry: w.now + DAY,
    ended: false,
    returned: 0n,
  };
  const oaths = [root];
  let purse = 0n;
  let approved = 0n;
  let paid = 0n;

  const attempt = async (
    expected: boolean,
    what: string,
    act: () => Promise<unknown>,
  ) => {
    const worked = await act().then(
      () => true,
      () => false,
    );
    expect(worked, `seed ${seed}: ${what}`).toBe(expected);
    return worked;
  };

  const actions = {
    async pay() {
      const o = some(oaths);
      const amount = dollars();
      const toThief = pick(6) === 0;
      const allowed =
        alive(o, w.now) &&
        !toThief &&
        amount > 0n &&
        amount <= o.perTx &&
        o.used + amount <= o.cap &&
        amount <= purse &&
        amount <= approved;
      const recipient = toThief ? w.thief : w.shop;
      const act = async () =>
        w.pay(o.address, amount, { signer: o.agent, recipient });
      if (await attempt(allowed, `pay ${amount} at depth ${o.depth}`, act)) {
        o.used += amount;
        purse -= amount;
        approved -= amount;
        paid += amount;
        seen.paid++;
      } else seen.refused++;
    },
    async fund() {
      const amount = usdc(1 + pick(6));
      approved = usdc(1 + pick(20));
      await w.fund(root.address, amount, approved);
      purse += amount;
    },
    async delegate() {
      const parent = some(oaths.filter((o) => o.depth < 4));
      const agent = w.wallet();
      const cap = dollars() + 1n;
      const perTx = dollars() + 1n;
      const expiry = w.now + (1 + pick(30)) * HOUR;
      const allowed =
        alive(parent, w.now) &&
        parent.depth < 3 &&
        perTx <= cap &&
        cap <= parent.cap - parent.used &&
        perTx <= parent.perTx &&
        expiry <= parent.expiry;
      const oathId = w.newId();
      const act = async () => {
        const { ix } = await w.client.buildDelegateOathIx({
          delegator: parent.agent.publicKey,
          subAgent: agent.publicKey,
          parentOath: parent.address,
          chain: await w.client.fetchChain(await w.oath(parent.address)),
          oathId,
          terms: w.terms({
            spendCap: cap,
            perTxCap: perTx,
            expiry,
            actionTypes: ["Payment", "Delegate"],
          }),
        });
        return w.client.send([ix], [parent.agent, agent]);
      };
      if (
        await attempt(allowed, `delegate ${cap} at depth ${parent.depth}`, act)
      ) {
        parent.used += cap;
        seen.delegated++;
        oaths.push({
          address: deriveOathPda(
            parent.agent.publicKey,
            agent.publicKey,
            oathId,
          )[0],
          agent,
          parent,
          depth: parent.depth + 1,
          cap,
          perTx,
          used: 0n,
          expiry,
          ended: false,
          returned: 0n,
        });
      }
    },
    async revoke() {
      const o = some(oaths.filter((x) => x.parent && !x.ended));
      if (!o) return;
      const by = o.parent!.agent;
      const act = async () =>
        w.client.send(
          [await w.client.buildRevokeOathIx(await w.oath(o.address))],
          [by],
        );
      if (await attempt(true, "revoke", act)) o.ended = true;
    },
    async settle() {
      const o = some(oaths.filter((x) => x.parent));
      if (!o) return;
      const act = async () =>
        w.client.send(
          [await w.client.buildSettleDelegationIx(await w.oath(o.address))],
          [w.bank],
        );
      const allowed = over(o, w.now) || over(o.parent!, w.now);
      if (await attempt(allowed, "settle", act)) {
        const unspent = o.cap - o.used;
        if (unspent > o.returned) seen.settled++;
        o.parent!.used -= unspent - o.returned;
        o.returned = unspent;
      }
    },
    async extend() {
      if (!alive(root, w.now)) return;
      root.cap += usdc(1);
      const ix = await w.client.buildExtendOathIx({
        user: w.user.publicKey,
        oath: root.address,
        newSpendCap: root.cap,
      });
      await w.client.send([ix], [w.user]);
    },
    async wait() {
      w.advance(pick(3 * HOUR));
    },
  };
  const weights: (keyof typeof actions)[] = [
    ...Array<"pay">(8).fill("pay"),
    ...Array<"delegate">(4).fill("delegate"),
    "fund",
    "fund",
    "revoke",
    "settle",
    "settle",
    "settle",
    "extend",
    "wait",
  ];

  for (let i = 0; i < steps; i++) {
    await actions[some(weights)]();
    expect(await w.dollars(w.shop), `seed ${seed}, step ${i}`).toBe(paid);
    expect(await w.dollars(w.thief)).toBe(0n);
    expect(root.used <= root.cap).toBe(true);
    for (const o of oaths) {
      expect((await w.oath(o.address)).spent, `seed ${seed}, step ${i}`).toBe(
        o.used,
      );
    }
  }
  return seen;
}

describe("whatever order people act in", () => {
  it("the program agrees with an independent model of the rules", async () => {
    const total = { paid: 0, refused: 0, delegated: 0, settled: 0 };
    for (let seed = 1; seed <= 32; seed++) {
      const seen = await play(seed, 60);
      for (const k of Object.keys(total) as (keyof typeof total)[])
        total[k] += seen[k];
    }
    // A run where little happened would prove little.
    expect(total.paid).toBeGreaterThan(100);
    expect(total.refused).toBeGreaterThan(100);
    expect(total.delegated).toBeGreaterThan(50);
    expect(total.settled).toBeGreaterThan(25);
  }, 60_000);
});
