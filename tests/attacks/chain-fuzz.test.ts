import {
  type ActionType,
  derivePurse,
  DomainMerkleTree,
  type OathTerms,
  usdc,
} from "@oath-protocol/sdk";
import { unpackAccount } from "@solana/spl-token";
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { DAY, HOUR, World } from "../program/world.js";

/**
 * A second randomised test with a richer model than invariants.test.ts: four
 * keys that take every role, ids that repeat so oaths are closed and made
 * again at the same address, websites, extensions, rulings and every way an
 * oath can end. Each step the model says what must happen, the chain does it,
 * and any disagreement stops the run with the seed and the last steps.
 *
 * FUZZ_SECONDS sets how long to keep trying seeds (default 10), starting at
 * FUZZ_FROM. FUZZ_SEED runs one seed, and FUZZ_STEPS sets its length.
 *
 * The model follows the program where the program departs from its promises
 * (a sub-oath's actions are only checked against its own oath, and a stranger's
 * cascade returns the stake at once). Those are shown in chain.test.ts.
 */

const SECONDS = Number(process.env.FUZZ_SECONDS ?? 10);
const ONE_SEED = process.env.FUZZ_SEED ? Number(process.env.FUZZ_SEED) : null;
const FROM = Number(process.env.FUZZ_FROM ?? 1);
const STEPS = Number(process.env.FUZZ_STEPS ?? 120);

const SITES = ["a.com", "b.com", "c.com", "d.com", "e.com"];
const TYPES: ActionType[] = [
  "Payment",
  "DataRead",
  "ApiCall",
  "TokenTransfer",
  "Signature",
  "MultimodalInput",
  "Delegate",
];
const FEE = 1_000_000n;

function random(seed: number) {
  let s = seed >>> 0;
  return (below: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * below);
  };
}

type Status = "Active" | "Revoked" | "Slashed" | "Fulfilled" | "Expired";

interface Oath {
  addr: PublicKey;
  user: Keypair;
  agent: Keypair;
  id: bigint;
  status: Status;
  cap: bigint;
  perTx: bigint;
  spent: bigint;
  expiry: number;
  created: number;
  types: ActionType[];
  recipients: PublicKey[];
  sites: string[] | null;
  stake: bigint;
  vault: bigint;
  actions: number;
}

interface Link {
  child: PublicKey;
  parent: PublicKey;
  delegator: PublicKey;
  depth: number;
  created: number;
}

interface Purse {
  owner: PublicKey;
  balance: bigint;
  delegate: PublicKey | null;
  delegated: bigint;
}

const key = (k: PublicKey) => k.toBase58();

class Disagreement extends Error {}

async function play(seed: number, steps: number) {
  const w = await World.start();
  const pick = random(seed);
  const some = <T>(items: readonly T[]): T => items[pick(items.length)]!;
  const chance = (n: number) => pick(n) === 0;

  const keys = [w.user, w.agent, w.wallet(), w.wallet()];
  for (const k of keys) await w.give(k.publicKey, usdc(1000));
  const alt = Keypair.generate().publicKey;
  await w.give(alt, 0n);
  const judge = Keypair.generate();
  w.setUpgradeAuthority(w.bank.publicKey);
  await w.client.send(
    [
      await w.client.buildInitializeConfigIx({
        authority: w.bank.publicKey,
        judge: judge.publicKey,
        keeperFeeLamports: FEE,
        minStakeLamports: 0n,
      }),
    ],
    [w.bank],
  );
  const pool = [w.shop, alt, w.thief];

  const oaths = new Map<string, Oath>();
  const links = new Map<string, Link>();
  const purses = new Map<string, Purse>();
  const everSeen = new Set<string>();
  const closed: { user: Keypair; agent: Keypair; id: bigint }[] = [];
  const received = new Map(pool.map((p) => [key(p), 0n]));
  const log: string[] = [];
  const seen: Record<string, number> = {};
  const count = (what: string) => (seen[what] = (seen[what] ?? 0) + 1);

  const active = (o: Oath) => o.status === "Active" && w.now < o.expiry;
  const treeOf = (sites: string[]) => new DomainMerkleTree(sites);
  const rootHash = (sites: string[] | null) =>
    sites ? treeOf(sites).root() : new Uint8Array(32);

  /** Why a transaction failed, for the report. */
  const why = (err: unknown) => {
    const e = err as { message?: string; logs?: string[] };
    const logs = (e.logs ?? []).filter((l) => /Error|failed/.test(l));
    return [e.message?.split("\n")[0], ...logs.slice(-2)].join(" | ");
  };

  const attempt = async (
    expected: boolean,
    what: string,
    act: () => Promise<unknown>,
  ): Promise<boolean> => {
    let failure = "";
    const worked = await act().then(
      () => true,
      (err: unknown) => {
        failure = why(err);
        return false;
      },
    );
    log.push(`${w.now} ${what} -> ${worked ? "ok" : "refused"}`);
    if (worked !== expected) {
      throw new Disagreement(
        `seed ${seed}: ${what}\n  chain ${worked ? "allowed" : "refused"} it, model said ${
          expected ? "allow" : "refuse"
        }. ${failure}\n  last steps:\n    ${log.slice(-12).join("\n    ")}`,
      );
    }
    count(`${what.split(" ")[0]} ${worked ? "ok" : "no"}`);
    return worked;
  };

  const incumbent = (a: PublicKey) => oaths.get(key(a));
  const linkAbove = (o: Oath) => links.get(key(o.addr));
  const depthOf = (o: Oath) => linkAbove(o)?.depth ?? 0;
  const chainOf = (o: Oath): Link[] => {
    const chain: Link[] = [];
    let l = linkAbove(o);
    while (l) {
      chain.push(l);
      const p = incumbent(l.parent);
      l = p ? linkAbove(p) : undefined;
      if (!p) break;
    }
    return chain;
  };
  const termsOf = (o: Oath): OathTerms => ({
    ...w.terms({ recipients: o.recipients, actionTypes: o.types }),
    spendCap: o.cap,
    perTxCap: o.perTx,
    stakeAmount: o.stake,
    allowedActionTypes: o.types,
    allowedRecipients: o.recipients,
    allowedDomainsHash: rootHash(o.sites),
    expiry: o.expiry,
  });
  const purseKey = (o: Oath) => key(derivePurse(o.user.publicKey, o.addr));

  const randomSites = (): string[] | null => {
    const r = pick(6);
    if (r < 3) return null;
    if (r === 3) return SITES;
    if (r === 4) return [some(SITES)];
    return SITES.slice(0, 1 + pick(4));
  };
  const randomTypes = (): ActionType[] => {
    const out = new Set<ActionType>([some(TYPES)]);
    if (!chance(4)) out.add("Payment");
    if (!chance(3)) out.add("Delegate");
    for (let i = pick(3); i > 0; i--) out.add(some(TYPES));
    return [...out];
  };
  const randomRecipients = () => {
    const out = new Set<PublicKey>([some(pool)]);
    if (!chance(2)) out.add(w.shop);
    for (let i = pick(2); i > 0; i--) out.add(some(pool));
    return [...out];
  };
  const dollars = () => BigInt(1 + pick(900)) * 10_000n;

  const check = async (step: number) => {
    const here = `seed ${seed}, step ${step}`;
    const fail = (msg: string) =>
      new Disagreement(
        `${here}: ${msg}\n  last steps:\n    ${log.slice(-12).join("\n    ")}`,
      );
    for (const [k, m] of oaths) {
      const c = await w.client.fetchOath(new PublicKey(k));
      if (!c) throw fail(`oath ${m.id} is gone on chain`);
      const same =
        c.status === m.status &&
        c.spent === m.spent &&
        c.spendCap === m.cap &&
        c.perTxCap === m.perTx &&
        c.expiry === m.expiry &&
        c.createdAt === m.created &&
        c.actionCount === m.actions &&
        c.allowedRecipients.length === m.recipients.length &&
        c.allowedActionTypes.length === m.types.length;
      if (!same) {
        throw fail(
          `oath ${k} differs. chain ${c.status} spent ${c.spent}/${c.spendCap} perTx ${c.perTxCap} exp ${c.expiry} n${c.actionCount}; model ${m.status} spent ${m.spent}/${m.cap} perTx ${m.perTx} exp ${m.expiry} n${m.actions}`,
        );
      }
      const vault = BigInt(await w.connection.getBalance(c.stakeVault));
      if (vault !== m.vault)
        throw fail(`vault of ${k}: chain ${vault}, model ${m.vault}`);
      const link = await w.client.fetchDelegationLink(m.addr);
      const l = links.get(k);
      if (!!link !== !!l)
        throw fail(`link of ${k}: chain ${!!link}, model ${!!l}`);
      if (
        link &&
        l &&
        (link.depth !== l.depth || !link.parentOath.equals(l.parent))
      )
        throw fail(`link of ${k} differs`);
    }
    for (const k of everSeen) {
      if (oaths.has(k)) continue;
      if (await w.client.fetchOath(new PublicKey(k)))
        throw fail(`closed oath ${k} still exists on chain`);
    }
    for (const [k, p] of purses) {
      const info = await w.connection.getAccountInfo(new PublicKey(k));
      const t = unpackAccount(new PublicKey(k), info);
      const delegate = t.delegate?.toBase58() ?? null;
      const modelDelegate = p.delegate ? key(p.delegate) : null;
      if (
        t.amount !== p.balance ||
        delegate !== modelDelegate ||
        (p.delegate && t.delegatedAmount !== p.delegated)
      )
        throw fail(
          `purse ${k}: chain ${t.amount} ${delegate} ${t.delegatedAmount}; model ${p.balance} ${modelDelegate} ${p.delegated}`,
        );
    }
    for (const r of pool) {
      if ((await w.dollars(r)) !== received.get(key(r)))
        throw fail(`balance of recipient ${key(r)} differs`);
    }
  };

  const created = (o: Oath) => {
    oaths.set(key(o.addr), o);
    everSeen.add(key(o.addr));
  };

  const actions = {
    async createRoot(forced?: {
      user: Keypair;
      agent: Keypair;
      id: bigint;
    }): Promise<void> {
      // Half the time, take the address of an oath that was closed.
      const again =
        forced ?? (closed.length && chance(2) ? some(closed) : null);
      const user = again?.user ?? some(keys);
      const agent = again?.agent ?? some(keys);
      const id = again?.id ?? BigInt(1 + pick(2));
      const addr = w.oathAddress(user.publicKey, agent.publicKey, id);
      const cap = dollars() * BigInt(2 + pick(4));
      const perTx = 1n + BigInt(pick(Number(cap)));
      const stake = BigInt(1_000_000 + pick(5_000_000));
      const sites = randomSites();
      const types = chance(5)
        ? randomTypes()
        : [
            ...new Set<ActionType>([
              "Payment",
              "Delegate",
              "DataRead",
              some(TYPES),
            ]),
          ];
      const recipients = chance(4) ? randomRecipients() : [w.shop, alt];
      const expiry = w.now + (2 + pick(20)) * HOUR;
      const o: Oath = {
        addr,
        user,
        agent,
        id,
        status: "Active",
        cap,
        perTx,
        spent: 0n,
        expiry,
        created: w.now,
        types,
        recipients,
        sites,
        stake,
        vault: stake,
        actions: 0,
      };
      const ok = await attempt(
        !oaths.has(key(addr)),
        `create ${id} ${user.publicKey.toBase58().slice(0, 4)}/${agent.publicKey.toBase58().slice(0, 4)}`,
        async () => {
          const { ix } = await w.client.buildCreateOathIx({
            user: user.publicKey,
            agent: agent.publicKey,
            oathId: id,
            terms: termsOf(o),
          });
          const signers = user === agent ? [user] : [user, agent];
          return w.client.send([ix], signers);
        },
      );
      if (ok) {
        created(o);
        if (!chance(5)) await actions.fund(o);
      }
    },

    async fund(only?: Oath): Promise<void> {
      const roots = [...oaths.values()].filter((o) => !linkAbove(o));
      if (!roots.length) return;
      const o = only ?? some(roots);
      const amount = BigInt(1 + pick(12)) * 1_000_000n;
      const approve = chance(4) ? BigInt(1 + pick(30)) * 1_000_000n : amount;
      await w.client.send(
        await w.client.buildFundPurseIxs({
          user: o.user.publicKey,
          oath: o.addr,
          mint: w.usd,
          amount,
          approve,
        }),
        [o.user],
      );
      const k = purseKey(o);
      const p = purses.get(k) ?? {
        owner: o.user.publicKey,
        balance: 0n,
        delegate: null,
        delegated: 0n,
      };
      p.balance += amount;
      p.delegate = o.addr;
      p.delegated = approve;
      purses.set(k, p);
      count("fund");
    },

    async pay() {
      if (!oaths.size) return;
      const live = [...oaths.values()].filter(active);
      const o =
        live.length && !chance(6) ? some(live) : some([...oaths.values()]);
      const trueChain = chainOf(o);
      const cut = chance(5) ? pick(trueChain.length + 1) : trueChain.length;
      const used = trueChain.slice(0, cut);
      const trueRoot = trueChain.length
        ? (incumbent(trueChain.at(-1)!.parent) ?? o)
        : o;
      // The program's root is the last oath the caller names.
      const claimedRoot = used.length ? incumbent(used.at(-1)!.parent) : o;
      const recipient = chance(8) ? some(pool) : some(o.recipients);
      const room = o.cap - o.spent < o.perTx ? o.cap - o.spent : o.perTx;
      const amount = chance(10)
        ? 0n
        : chance(8)
          ? dollars()
          : room > 0n
            ? 1n + BigInt(pick(Number(room)))
            : 1n;
      const domain =
        o.sites && !chance(8)
          ? some(o.sites)
          : chance(6)
            ? "evil.com"
            : chance(3)
              ? ""
              : some(SITES);
      const proof =
        o.sites && o.sites.includes(domain)
          ? treeOf(o.sites).getProof(domain)
          : [];
      const purseAddr = derivePurse(trueRoot.user.publicKey, trueRoot.addr);
      const purse = purses.get(key(purseAddr));

      let allowed =
        active(o) &&
        o.types.includes("Payment") &&
        o.recipients.some((r) => r.equals(recipient)) &&
        amount > 0n &&
        amount <= o.perTx &&
        o.spent + amount <= o.cap &&
        (!o.sites || (domain !== "" && o.sites.includes(domain)));
      // Only the oaths the caller names are checked, up to the one they stop at.
      for (const l of used) {
        const p = incumbent(l.parent);
        if (!p || !active(p)) allowed = false;
      }
      if (!claimedRoot) allowed = false;
      const sameAsSigner = true;
      allowed =
        allowed &&
        sameAsSigner &&
        !!purse &&
        !!claimedRoot &&
        purse.owner.equals(claimedRoot.user.publicKey) &&
        !!purse.delegate &&
        purse.delegate.equals(claimedRoot.addr) &&
        purse.delegated >= amount &&
        purse.balance >= amount;

      const ok = await attempt(
        allowed,
        `pay ${amount} depth ${trueChain.length}${cut < trueChain.length ? " cut" : ""} to ${recipient === w.shop ? "shop" : recipient === alt ? "alt" : "thief"}`,
        async () => {
          const ix = await w.client.buildPayIx({
            agent: o.agent.publicKey,
            oath: o.addr,
            purse: purseAddr,
            mint: w.usd,
            recipient,
            amount,
            domain,
            merkleProof: proof,
            chain: used.map((l) => ({
              pda: PublicKey.findProgramAddressSync(
                [Buffer.from("delegation"), l.child.toBuffer()],
                w.client.programId,
              )[0],
              parentOath: l.parent,
            })),
          });
          return w.client.send([ix], [w.bank, o.agent]);
        },
      );
      if (ok) {
        o.spent += amount;
        o.actions++;
        purse!.balance -= amount;
        purse!.delegated -= amount;
        if (purse!.delegated === 0n) purse!.delegate = null;
        received.set(key(recipient), received.get(key(recipient))! + amount);
      }
    },

    async record() {
      if (!oaths.size) return;
      const live = [...oaths.values()].filter(active);
      const o =
        live.length && !chance(5) ? some(live) : some([...oaths.values()]);
      const type = chance(3) ? some(TYPES) : some(o.types);
      const recipient = chance(6) ? some(pool) : some(o.recipients);
      const amount = chance(3)
        ? 0n
        : BigInt(
            1 +
              pick(
                Math.max(1, Number(o.perTx < 200_000n ? o.perTx : 200_000n)),
              ),
          );
      const domain =
        o.sites && !chance(6) ? some(o.sites) : chance(3) ? "" : some(SITES);
      const proof =
        o.sites && o.sites.includes(domain)
          ? treeOf(o.sites).getProof(domain)
          : [];
      const allowed =
        active(o) &&
        (amount > 0n || !["Payment", "TokenTransfer"].includes(type)) &&
        o.types.includes(type) &&
        o.recipients.some((r) => r.equals(recipient)) &&
        amount <= o.perTx &&
        o.spent + amount <= o.cap &&
        (!o.sites || (domain !== "" && o.sites.includes(domain)));
      const ok = await attempt(allowed, `record ${type} ${amount}`, async () =>
        w.client.send(
          [
            await w.client.buildRecordActionIx({
              agent: o.agent.publicKey,
              oath: o.addr,
              actionType: type,
              recipient,
              amount,
              domain,
              merkleProof: proof,
            }),
          ],
          [o.agent],
        ),
      );
      if (ok) {
        o.spent += amount;
        o.actions++;
      }
    },

    async delegate() {
      if (!oaths.size) return;
      const live = [...oaths.values()].filter(
        (o) => active(o) && o.types.includes("Delegate"),
      );
      const parent =
        live.length && !chance(6) ? some(live) : some([...oaths.values()]);
      const sub = some(keys);
      const id = BigInt(1 + pick(2));
      const addr = w.oathAddress(parent.agent.publicKey, sub.publicKey, id);
      const free = parent.cap - parent.spent;
      const cap = chance(6)
        ? free + 1n
        : free > 1n
          ? 1n + BigInt(pick(Number(free)))
          : 1n;
      const perTx = chance(8)
        ? parent.perTx + 1n
        : 1n + BigInt(pick(Number(cap < parent.perTx ? cap : parent.perTx)));
      const stake = BigInt(1_000_000 + pick(5_000_000));
      const expiry = chance(8)
        ? parent.expiry + 1
        : w.now + 1 + pick(Math.max(1, parent.expiry - w.now));
      const types = chance(6)
        ? randomTypes()
        : parent.types.filter(() => !chance(4));
      const recipients = chance(6)
        ? randomRecipients()
        : parent.recipients.filter(() => !chance(3));
      let sites: string[] | null;
      let proof: Uint8Array[] = [];
      let sitesOk = true;
      if (parent.sites) {
        const r = pick(7);
        sites =
          r === 0
            ? null
            : r === 1
              ? parent.sites
              : r === 2
                ? [some(SITES)]
                : parent.sites.slice(0, 1 + pick(parent.sites.length));
        if (sites) {
          try {
            proof = treeOf(parent.sites).narrow(sites).proof;
          } catch {
            sitesOk = false;
          }
        } else sitesOk = false;
      } else sites = randomSites();

      const depth = depthOf(parent) + 1;
      const allowed =
        parent.status === "Active" &&
        w.now < parent.expiry &&
        parent.types.includes("Delegate") &&
        depth <= 3 &&
        types.length > 0 &&
        recipients.length > 0 &&
        perTx <= cap &&
        sitesOk &&
        cap <= parent.cap - parent.spent &&
        perTx <= parent.perTx &&
        expiry <= parent.expiry &&
        types.every((t) => parent.types.includes(t)) &&
        recipients.every((r) => parent.recipients.some((p) => p.equals(r))) &&
        !oaths.has(key(addr));
      const child: Oath = {
        addr,
        user: parent.agent,
        agent: sub,
        id,
        status: "Active",
        cap,
        perTx,
        spent: 0n,
        expiry,
        created: w.now,
        types,
        recipients,
        sites,
        stake,
        vault: stake,
        actions: 0,
      };
      const ok = await attempt(
        allowed,
        `delegate d${depth} ${cap}`,
        async () => {
          const { ix } = await w.client.buildDelegateOathIx({
            delegator: parent.agent.publicKey,
            subAgent: sub.publicKey,
            parentOath: parent.addr,
            oathId: id,
            terms: termsOf(child),
            domainsProof: proof,
          });
          const signers =
            parent.agent === sub ? [parent.agent] : [parent.agent, sub];
          return w.client.send([ix], signers);
        },
      );
      if (ok) {
        parent.spent += cap;
        created(child);
        links.set(key(addr), {
          child: addr,
          parent: parent.addr,
          delegator: parent.agent.publicKey,
          depth,
          created: w.now,
        });
      }
    },

    async settle(forced?: Link): Promise<void> {
      const open = [...links.values()];
      if (!open.length) return;
      const l = forced ?? some(open);
      const child = incumbent(l.child)!;
      const parent = incumbent(l.parent);
      const unspent = child.cap - child.spent;
      const counts = !!parent && l.created >= parent.created;
      const allowed = !active(child) && (!counts || parent!.spent >= unspent);
      const ok = await attempt(allowed, `settle d${l.depth}`, async () => {
        const view = (await w.client.fetchDelegationLink(l.child))!;
        return w.client.send(
          [await w.client.buildSettleDelegationIx(view)],
          [w.bank],
        );
      });
      if (ok) {
        if (parent && !counts) count("stale settle");
        if (counts) parent!.spent -= unspent;
        links.delete(key(l.child));
      }
    },

    async cascade() {
      const open = [...links.values()];
      if (!open.length) return;
      const l = some(open);
      const child = incumbent(l.child)!;
      const parent = incumbent(l.parent);
      const allowed = child.status === "Active" && !!parent && !active(parent);
      const ok = await attempt(allowed, "cascade", async () => {
        const view = (await w.client.fetchDelegationLink(l.child))!;
        return w.client.send(
          [
            await w.client.buildCascadeRevokeDelegatedIx({
              ...view,
              caller: w.bank.publicKey,
            }),
          ],
          [w.bank],
        );
      });
      if (ok) {
        child.status = "Revoked";
        child.vault = 0n;
      }
    },

    async end(forced?: Oath): Promise<void> {
      if (!oaths.size) return;
      const o = forced ?? some([...oaths.values()]);
      const how = forced
        ? "revoke"
        : some(["revoke", "fulfill", "expire"] as const);
      if (!forced && !chance(3) && o.status !== "Active") return;
      const afterWindow = w.now >= o.expiry + DAY;
      const allowed =
        o.status === "Active" && (how !== "expire" || afterWindow);
      const ok = await attempt(allowed, `${how}`, async () => {
        const view = await w.oath(o.addr);
        if (how === "expire")
          return w.client.send(
            [
              await w.client.buildExpireOathIx({
                ...view,
                keeper: w.bank.publicKey,
              }),
            ],
            [w.bank],
          );
        const ix =
          how === "revoke"
            ? await w.client.buildRevokeOathIx(view)
            : await w.client.buildFulfillOathIx(view);
        return w.client.send([ix], [o.user]);
      });
      if (ok) {
        o.status =
          how === "revoke"
            ? "Revoked"
            : how === "fulfill"
              ? "Fulfilled"
              : "Expired";
        o.vault = 0n;
      }
    },

    async slash() {
      if (!oaths.size) return;
      const o = some([...oaths.values()]);
      const amount = chance(6)
        ? 0n
        : chance(6)
          ? o.vault + 1n
          : 1n + BigInt(pick(Number(o.vault || 1n)));
      const allowed = o.status === "Active" && amount > 0n && amount <= o.vault;
      const ok = await attempt(
        allowed,
        `slash ${amount}/${o.vault}`,
        async () =>
          w.client.send(
            await w.client.buildSlashIxs({
              ...(await w.oath(o.addr)),
              slasher: w.bank.publicKey,
              amount,
              evidenceHash: new Uint8Array(32).fill(pick(255)),
              judgeSecretKey: judge.secretKey,
            }),
            [w.bank],
          ),
      );
      if (ok) {
        o.status = "Slashed";
        o.vault = 0n;
      }
    },

    async close(forced?: Oath): Promise<void> {
      if (!oaths.size) return;
      const ready = [...oaths.values()].filter(
        (x) =>
          x.status !== "Active" && w.now >= x.expiry && !links.has(key(x.addr)),
      );
      const o =
        forced ??
        (ready.length && !chance(5) ? some(ready) : some([...oaths.values()]));
      const allowed =
        o.status !== "Active" && w.now >= o.expiry && !links.has(key(o.addr));
      const ok = await attempt(allowed, "close", async () =>
        w.client.send(
          [
            await w.client.buildCloseOathIx({
              oathPda: o.addr,
              user: o.user.publicKey,
            }),
          ],
          [o.user],
        ),
      );
      if (ok) {
        oaths.delete(key(o.addr));
        closed.push(o);
      }
    },

    async extend() {
      if (!oaths.size) return;
      const o = some([...oaths.values()]);
      const newExpiry = chance(2)
        ? null
        : o.expiry + (chance(5) ? 0 : 1 + pick(5 * HOUR));
      const newCap = chance(2)
        ? null
        : o.cap + (chance(5) ? -1n : BigInt(pick(500)) * 10_000n);
      const newPerTx = chance(2)
        ? null
        : o.perTx + (chance(5) ? -1n : BigInt(pick(300)) * 10_000n);
      const extra = chance(2) ? [] : [some(pool), some(pool)];
      const merged = [...o.recipients];
      let overflow = false;
      let changed = false;
      for (const r of extra) {
        if (!merged.some((m) => m.equals(r))) {
          merged.push(r);
          changed = true;
        }
      }
      if (newExpiry !== null) changed = true;
      if (newCap !== null) changed = true;
      if (newPerTx !== null) changed = true;
      overflow = merged.length > 16;
      const cap = newCap ?? o.cap;
      const allowed =
        !links.has(key(o.addr)) &&
        o.status === "Active" &&
        w.now < o.expiry &&
        (newExpiry === null || (newExpiry > o.expiry && newExpiry > w.now)) &&
        (newCap === null || newCap >= o.cap) &&
        (newPerTx === null || (newPerTx >= o.perTx && newPerTx <= cap)) &&
        !overflow &&
        changed;
      const ok = await attempt(allowed, "extend", async () =>
        w.client.send(
          [
            await w.client.buildExtendOathIx({
              user: o.user.publicKey,
              oath: o.addr,
              newExpiry,
              newSpendCap: newCap,
              newPerTxCap: newPerTx,
              additionalRecipients: extra,
            }),
          ],
          [o.user],
        ),
      );
      if (ok) {
        if (newExpiry !== null) o.expiry = newExpiry;
        if (newCap !== null) o.cap = newCap;
        if (newPerTx !== null) o.perTx = newPerTx;
        o.recipients = merged;
      }
    },

    /** Close a parent with unsettled children, make it again, then settle them. */
    async stale(): Promise<void> {
      const parents = [...links.values()]
        .map((l) => incumbent(l.parent))
        .filter((p): p is Oath => !!p && !linkAbove(p));
      if (!parents.length) return;
      const p = some(parents);
      if (w.now < p.expiry) w.setTime(p.expiry);
      if (p.status === "Active") await actions.end(p);
      await actions.close(p);
      if (oaths.has(key(p.addr))) return;
      await actions.createRoot({ user: p.user, agent: p.agent, id: p.id });
      await actions.fund(incumbent(p.addr));
      for (const l of [...links.values()])
        if (l.parent.equals(p.addr)) await actions.settle(l);
      count("stale run");
    },

    async wait() {
      const edges = [...oaths.values()].flatMap((o) => [
        o.expiry - 1,
        o.expiry,
        o.expiry + DAY - 1,
        o.expiry + DAY,
      ]);
      const future = edges.filter((t) => t > w.now);
      if (future.length && chance(2)) w.setTime(some(future));
      else w.advance(1 + pick(2 * HOUR));
      log.push(`${w.now} wait`);
    },
  };

  const weights: (keyof typeof actions)[] = [
    ...Array<"pay">(10).fill("pay"),
    ...Array<"delegate">(8).fill("delegate"),
    ...Array<"createRoot">(4).fill("createRoot"),
    ...Array<"fund">(4).fill("fund"),
    ...Array<"settle">(4).fill("settle"),
    ...Array<"record">(3).fill("record"),
    ...Array<"extend">(2).fill("extend"),
    ...Array<"end">(3).fill("end"),
    ...Array<"cascade">(2).fill("cascade"),
    ...Array<"close">(3).fill("close"),
    ...Array<"slash">(1).fill("slash"),
    ...Array<"wait">(4).fill("wait"),
    "stale",
  ];
  for (let i = 0; i < steps; i++) {
    await actions[some(weights)]();
    await check(i);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return seen;
}

describe("a richer model of the whole life of oaths", () => {
  it("never disagrees with the chain", async () => {
    const totals: Record<string, number> = {};
    const started = Date.now();
    let runs = 0;
    for (let seed = ONE_SEED ?? FROM; ; seed++) {
      const seen = await play(seed, STEPS);
      runs++;
      for (const [k, v] of Object.entries(seen))
        totals[k] = (totals[k] ?? 0) + v;
      if (ONE_SEED !== null || Date.now() - started > SECONDS * 1000) break;
    }
    console.log(`${runs} seeds`, JSON.stringify(totals));
    expect(runs).toBeGreaterThan(0);
  }, 600_000);
});
