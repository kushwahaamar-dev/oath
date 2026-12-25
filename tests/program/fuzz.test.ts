import {
  ACTION_TYPES,
  type ActionType,
  buildSlashSignatureIx,
  derivePurse,
  deriveVaultPda,
  DomainMerkleTree,
  errorCodeIn,
  type OathAccountView,
  type OathStatus,
  type OathTerms,
  usdc,
} from "@oath-protocol/sdk";
import { ACCOUNT_SIZE, unpackAccount } from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  SendTransactionError,
  type Signer,
  SystemProgram,
  type TransactionInstruction,
} from "@solana/web3.js";
import { beforeAll, describe, expect, it } from "vitest";

import { DAY, HOUR, World } from "./world.js";

/**
 * Random steps by four keys that take every role, against a model written from
 * the rules that never looks at the program: websites, rulings, extensions,
 * sub-oaths under ended and closed oaths, receipts, purses, the keeper fee, the
 * agent's record and every way an oath can end. Before each step the model says
 * whether it must work, which rule stops it if not, and what every balance and
 * counter will be after. Any difference ends the run with the seed and the last
 * steps.
 *
 * A plain run plays the same few seeds every time. To hunt for something new,
 * FUZZ_SECONDS keeps trying seeds for that long, starting at FUZZ_FROM.
 * FUZZ_SEED runs one seed, and FUZZ_STEPS sets its length.
 */

const SEEDS = 6;
const SECONDS = Number(process.env.FUZZ_SECONDS ?? 0);
const ONE_SEED = process.env.FUZZ_SEED ? Number(process.env.FUZZ_SEED) : null;
const FROM = Number(process.env.FUZZ_FROM ?? 1);
const STEPS = Number(process.env.FUZZ_STEPS ?? 120);

const SITES = ["a.com", "b.com", "c.com", "d.com", "e.com"];
const MAX_FEE = 10_000_000n;
const MAX_LIFE = 366 * DAY;
const ID_SLACK = HOUR;
const MAX_RECIPIENTS = 16;
const MAX_DEPTH = 3;
const SMALL_RECORD = 200_000n;

function random(seed: number) {
  let s = seed >>> 0;
  return (below: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * below);
  };
}

interface Oath {
  addr: PublicKey;
  user: Keypair;
  agent: Keypair;
  id: bigint;
  parent: Oath | null;
  depth: number;
  status: OathStatus;
  cap: bigint;
  perTx: bigint;
  spent: bigint;
  returned: bigint;
  /** What this oath itself paid or declared, not counting what it gave away. */
  acted: bigint;
  expiry: number;
  made: number;
  types: ActionType[];
  recipients: PublicKey[];
  sites: string[] | null;
  stake: bigint;
  fee: bigint;
  actions: number;
  closed: boolean;
}

type Terms = Pick<
  Oath,
  "cap" | "perTx" | "stake" | "expiry" | "types" | "recipients" | "sites"
>;

interface Purse {
  root: Oath;
  balance: bigint;
  approved: bigint;
  delegate: PublicKey | null;
}

interface Profile {
  authority: PublicKey;
  name: string;
  created: bigint;
  fulfilled: bigint;
  slashed: bigint;
  revoked: bigint;
  stake: bigint;
  slashedLamports: bigint;
  recorded: bigint;
}

interface Config {
  fee: bigint;
  min: bigint;
  paused: boolean;
  judge: Keypair;
  at: number;
}

interface Aim {
  kind: ActionType;
  recipient: PublicKey;
  amount: bigint;
  domain: string;
  proof: Uint8Array[];
  domainBad: string[];
}

interface Rents {
  oath: bigint;
  receipt: bigint;
  profile: bigint;
}

const KINDS = [
  "config",
  "register",
  "create",
  "fund",
  "pay",
  "record",
  "receipt",
  "delegate",
  "settle",
  "revoke",
  "fulfill",
  "expire",
  "slash",
  "close",
  "extend",
];

class Disagreement extends Error {}

const key = (k: PublicKey) => k.toBase58();
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const treeOf = (sites: string[]) => new DomainMerkleTree(sites);
const rootOf = (sites: string[] | null) =>
  sites ? treeOf(sites).root() : new Uint8Array(32);
const smaller = (a: bigint, b: bigint) => (a < b ? a : b);
const unspent = (o: Oath) => (o.cap > o.spent ? o.cap - o.spent : 0n);

/** The names of the rules that are broken, from a table of (broken?, rule). */
const broken = (...rules: [boolean, string][]) =>
  rules.filter(([bad]) => bad).map(([, rule]) => rule);

/** The rule that stopped a transaction. Anything but a program error is "Runtime". */
function reasonOf(err: SendTransactionError): string {
  const text = [err.message, ...(err.logs ?? [])].join("\n");
  const code =
    errorCodeIn(text) ?? /Error Code: (\w+)\./.exec(text)?.[1] ?? "Runtime";
  return /^(Account|Constraint)/.test(code) ? "Account" : code;
}

const onChain = (c: OathAccountView) => ({
  user: key(c.user),
  agent: key(c.agent),
  id: c.oathId,
  parent: c.parent && key(c.parent),
  depth: c.depth,
  status: c.status,
  cap: c.spendCap,
  perTx: c.perTxCap,
  spent: c.spent,
  returned: c.returned,
  expiry: c.expiry,
  made: c.createdAt,
  actions: c.actionCount,
  fee: c.keeperFee,
  stake: c.stakeAmount,
  types: c.allowedActionTypes,
  recipients: c.allowedRecipients.map(key),
  sites: hex(c.allowedDomainsHash),
});

const inModel = (o: Oath) => ({
  user: key(o.user.publicKey),
  agent: key(o.agent.publicKey),
  id: o.id,
  parent: o.parent && key(o.parent.addr),
  depth: o.depth,
  status: o.status,
  cap: o.cap,
  perTx: o.perTx,
  spent: o.spent,
  returned: o.returned,
  expiry: o.expiry,
  made: o.made,
  actions: o.actions,
  fee: o.fee,
  stake: o.stake,
  types: o.types,
  recipients: o.recipients.map(key),
  sites: hex(rootOf(o.sites)),
});

async function play(seed: number, steps: number, ruler: World, rents: Rents) {
  const w = await World.start();
  const pick = random(seed);
  const some = <T>(items: readonly T[]): T => items[pick(items.length)]!;
  const chance = (n: number) => pick(n) === 0;

  const people = [w.user, w.agent, w.wallet(), w.wallet()];
  const alt = Keypair.generate().publicKey;
  const pool = [w.shop, alt, w.thief];
  const inPool = (k: PublicKey) => pool.some((p) => p.equals(k));
  await w.give(alt, 0n);
  for (const p of people) await w.give(p.publicKey, usdc(1000));
  w.setUpgradeAuthority(w.bank.publicKey);
  const tokenRent = BigInt(
    await w.connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE),
  );

  const emptyRent = w.svm.minimumBalanceForRentExemption(0n);
  const oaths: Oath[] = [];
  const purses = new Map<string, Purse>();
  const receipts = new Map<string, { oath: Oath; aim: Aim; at: number }>();
  const profiles = new Map<string, Profile>();
  const lamports = new Map<string, bigint>();
  const vaults = new Map<string, bigint>();
  const dollars = new Map<string, bigint>();
  for (const k of [...people.map((p) => p.publicKey), ...pool])
    dollars.set(key(k), await w.dollars(k));
  let config: Config | null = null;
  let ids = 0n;

  const log: string[] = [];
  const seen: Record<string, number> = {};
  const count = (what: string) => (seen[what] = (seen[what] ?? 0) + 1);
  const recent = () => log.slice(-14).join("\n    ");

  const track = async (k: PublicKey) => {
    lamports.set(key(k), BigInt(await w.connection.getBalance(k)));
  };
  for (const p of people) await track(p.publicKey);
  const balance = (k: PublicKey) => lamports.get(key(k)) ?? 0n;
  const credit = (k: PublicKey, n: bigint) =>
    lamports.set(key(k), balance(k) + n);
  /** A wallet is never left holding something between nothing and the minimum. */
  const afford = (...bills: [PublicKey, bigint][]) => {
    const totals = new Map<string, bigint>();
    for (const [k, n] of bills)
      totals.set(key(k), (totals.get(key(k)) ?? 0n) + n);
    return [...totals].every(([k, n]) => {
      const left = (lamports.get(k) ?? 0n) - n;
      return left === 0n || left >= emptyRent;
    });
  };
  const canTake = (k: PublicKey, n: bigint) => balance(k) + n >= emptyRent;

  /** The bank pays every fee, so a wallet's balance changes only by what the model knows. */
  const go = (ixs: TransactionInstruction[], ...signers: Signer[]) => {
    const unique = new Map(signers.map((s) => [key(s.publicKey), s]));
    return w.client.send(ixs, [w.bank, ...unique.values()]);
  };

  const attempt = async (
    kind: string,
    denied: string[],
    detail: string,
    act: () => Promise<unknown>,
  ): Promise<boolean> => {
    let failure = undefined as SendTransactionError | undefined;
    const worked = await act().then(
      () => true,
      (err: unknown) => {
        if (!(err instanceof SendTransactionError)) throw err;
        failure = err;
        return false;
      },
    );
    const why = failure ? reasonOf(failure) : "";
    log.push(
      `${w.now} ${kind} ${detail} -> ${worked ? "ok" : `refused (${why})`}`,
    );
    const mismatch = (what: string) =>
      new Disagreement(
        `seed ${seed}: ${kind} ${detail}\n  ${what}\n  last steps:\n    ${recent()}`,
      );
    if (worked && denied.length)
      throw mismatch(`chain allowed it, model refuses: ${denied.join(", ")}`);
    if (!worked && !denied.length)
      throw mismatch(
        `chain refused it (${why}), model allows\n  ${failure?.message.split("\n").slice(0, 2).join(" ")}`,
      );
    if (!worked && !denied.includes(why))
      throw mismatch(
        `chain refused with ${why}, model expected ${denied.join(" or ")}`,
      );
    count(`${kind} ${worked ? "ok" : "no"}`);
    if (!worked) count(`  ${why}`);
    return worked;
  };

  const active = (o: Oath) => o.status === "Active" && w.now < o.expiry;
  const above = (o: Oath): Oath[] =>
    o.parent ? [o.parent, ...above(o.parent)] : [];
  const below = (o: Oath): Oath[] => oaths.filter((c) => c.parent === o);
  const existing = () => oaths.filter((o) => !o.closed);
  const idIsCurrent = (id: bigint) =>
    Math.abs(Number(id / 1000n) - w.now) <= ID_SLACK;
  const subtreeActed = (o: Oath): bigint =>
    below(o).reduce((sum, c) => sum + subtreeActed(c), o.acted);
  const bump = (agent: PublicKey, change: (p: Profile) => void) => {
    const p = profiles.get(key(agent));
    if (p) change(p);
  };
  const stranger = (not: Keypair) =>
    some(people.filter((p) => !p.publicKey.equals(not.publicKey)));
  const parties = (o: Oath) => ({
    oathPda: o.addr,
    user: o.user.publicKey,
    agent: o.agent.publicKey,
  });
  const taken = (addr: PublicKey) =>
    oaths.some((o) => !o.closed && o.addr.equals(addr));
  const randomOath = (usable: (o: Oath) => boolean) => {
    const ready = existing().filter(usable);
    return ready.length && !chance(12) ? some(ready) : some(oaths);
  };

  const newId = (offset = 0) =>
    BigInt(w.now + offset) * 1000n + (ids++ % 1000n);
  const drawId = () => {
    const roll = pick(20);
    if (roll < 12) return newId();
    if (roll < 15) return newId(-ID_SLACK + pick(10));
    if (roll < 17) return newId(pick(2 * ID_SLACK + 1) - ID_SLACK);
    if (roll === 17) return newId(ID_SLACK + 1);
    if (roll === 18) return newId(-ID_SLACK - 1);
    return newId(chance(2) ? 1_000_000 : -1_000_000);
  };
  const drawExpiry = () => {
    const roll = pick(40);
    if (roll === 0) return w.now + MAX_LIFE;
    if (roll === 1) return w.now + MAX_LIFE + 1;
    if (roll === 2) return w.now - pick(3);
    return w.now + 1 + pick(40 * HOUR);
  };
  const drawSites = (): string[] | null => {
    const r = pick(6);
    if (r < 3) return null;
    if (r === 3) return SITES;
    if (r === 4) return [some(SITES)];
    return SITES.slice(0, 1 + pick(4));
  };
  const drawTypes = (): ActionType[] => {
    const out = new Set<ActionType>(["Payment", "Delegate", "DataRead"]);
    if (chance(4)) out.delete("Payment");
    if (chance(4)) out.delete("Delegate");
    if (chance(5)) {
      out.clear();
      out.add(some(ACTION_TYPES));
    }
    for (let i = pick(3); i > 0; i--) out.add(some(ACTION_TYPES));
    return [...out];
  };
  const drawRecipients = (): PublicKey[] => {
    const out = new Set<PublicKey>([w.shop, alt]);
    if (chance(4)) out.add(w.thief);
    if (chance(5)) out.delete(w.shop);
    return [...out];
  };
  const dollarsOf = () => BigInt(1 + pick(900)) * 10_000n;

  const termsOf = (t: Terms): OathTerms => ({
    ...w.terms(),
    spendCap: t.cap,
    perTxCap: t.perTx,
    stakeAmount: t.stake,
    allowedActionTypes: t.types,
    allowedRecipients: t.recipients,
    allowedDomainsHash: rootOf(t.sites),
    expiry: t.expiry,
  });
  const feeFor = (stake: bigint) =>
    config ? smaller(config.fee, stake / 10n) : 0n;
  const newOath = (
    t: Terms,
    who: Pick<Oath, "addr" | "user" | "agent" | "id"> & Partial<Oath>,
  ): Oath => ({
    ...t,
    parent: null,
    depth: 0,
    status: "Active",
    spent: 0n,
    returned: 0n,
    acted: 0n,
    made: w.now,
    fee: feeFor(t.stake),
    actions: 0,
    closed: false,
    ...who,
  });

  /** What the rules say about the terms of any new oath, root or not. */
  const termsDenied = (t: Terms, id: bigint, duplicates: boolean) =>
    broken(
      [t.stake === 0n, "ZeroStake"],
      [t.perTx === 0n || t.perTx > t.cap, "InvalidCaps"],
      [!t.types.length || !t.recipients.length, "EmptyAllowlist"],
      [t.recipients.length > MAX_RECIPIENTS, "TooManyRecipients"],
      [duplicates, "DuplicateAllowlistEntry"],
      [!idIsCurrent(id), "IdNotCurrent"],
      [t.expiry <= w.now, "ExpiryInPast"],
      [t.expiry - w.now > MAX_LIFE, "ExpiryTooFar"],
      [!!config?.paused, "ProtocolPaused"],
      [!!config && t.stake < config.min, "StakeBelowMinimum"],
    );

  const drawChain = (o: Oath): PublicKey[] => {
    const truth = above(o).map((a) => a.addr);
    if (!chance(6)) return truth;
    const other = some(oaths).addr;
    return some([
      truth.slice(1),
      truth.slice(0, -1),
      [...truth].reverse(),
      [...truth, other],
      [other, ...truth],
      truth.map(() => other),
      [],
      truth.length ? [truth[0]!, ...truth] : [other],
    ]);
  };
  const chainDenied = (o: Oath, given: PublicKey[]) => {
    const truth = above(o);
    const wrong = given.findIndex(
      (g, i) => !g.equals(truth[i]?.addr ?? PublicKey.default),
    );
    const right = wrong === -1 ? given.length : wrong;
    return broken(
      [
        given.length !== truth.length || right < given.length,
        "BrokenDelegationChain",
      ],
      [
        truth.slice(0, right).some((t) => t.closed || !active(t)),
        "ParentOathInactive",
      ],
    );
  };
  const asChain = (given: PublicKey[]) => given.map((oathPda) => ({ oathPda }));

  const drawAim = (o: Oath, kind: ActionType, spends: boolean): Aim => {
    const reachable = spends ? o.recipients.filter(inPool) : o.recipients;
    const recipient =
      !reachable.length || chance(8) ? some(pool) : some(reachable);
    const room = smaller(o.perTx, unspent(o));
    const reach = spends ? room : smaller(room, SMALL_RECORD);
    const roll = pick(20);
    const amount =
      roll === 0
        ? 0n
        : roll === 1
          ? room + 1n
          : roll === 2
            ? dollarsOf()
            : reach > 0n
              ? 1n + BigInt(pick(Number(reach)))
              : 1n;

    let domain = o.sites ? some(o.sites) : some(["", ...SITES]);
    let proof = o.sites ? treeOf(o.sites).getProof(domain) : [];
    const twist = pick(24);
    if (o.sites && twist === 0) [domain, proof] = ["evil.com", []];
    if (o.sites && twist === 1) domain = "";
    if (o.sites && twist === 2) proof = [];
    if (o.sites && twist === 3) proof = treeOf(o.sites).getProof(some(o.sites));
    if (o.sites && twist === 4) domain = ` ${domain.toUpperCase()} `;
    if (twist === 5) domain = "x".repeat(254);
    if (twist === 6)
      proof = Array.from({ length: 17 }, () => new Uint8Array(32));
    const domainBad = broken(
      [domain.length > 253, "DomainTooLong"],
      [proof.length > 16, "MerkleProofTooDeep"],
      [
        !!o.sites &&
          !(
            domain !== "" &&
            DomainMerkleTree.verify(domain, proof, treeOf(o.sites).root())
          ),
        "InvalidDomainProof",
      ],
    );
    return { kind, recipient, amount, domain, proof, domainBad };
  };

  /** What the oath's own terms say about an action, apart from the oaths above. */
  const actionDenied = (o: Oath, a: Aim) =>
    broken(
      [o.closed, "Account"],
      [o.status !== "Active", "OathNotActive"],
      [w.now >= o.expiry, "OathExpired"],
      [
        a.amount === 0n && ["Payment", "TokenTransfer"].includes(a.kind),
        "ZeroAmount",
      ],
      [!o.types.includes(a.kind), "UnauthorizedActionType"],
      [!o.recipients.some((r) => r.equals(a.recipient)), "RecipientNotAllowed"],
      [a.amount > o.perTx, "PerTxCapExceeded"],
      [o.spent + a.amount > o.cap, "SpendCapExceeded"],
    ).concat(a.domainBad);

  /** An action went through: count it, and hold it to the promises about everything above. */
  const performed = (o: Oath, a: Aim) => {
    const fail = (what: string) =>
      new Disagreement(`seed ${seed}: ${what}\n    ${recent()}`);
    for (const up of above(o)) {
      if (!active(up)) throw fail("something was done under an ended oath");
      if (a.amount > up.perTx)
        throw fail("an action went over a limit above it");
    }
    o.spent += a.amount;
    o.acted += a.amount;
    o.actions++;
    for (const up of [o, ...above(o)])
      if (subtreeActed(up) > up.cap)
        throw fail("more was used than an oath above allowed");
  };

  const actions = {
    async config() {
      const authority = chance(4) ? stranger(w.bank) : w.bank;
      const fee = chance(5)
        ? MAX_FEE + 1n
        : some([0n, 300_000n, 1_000_000n, MAX_FEE]);
      const min = some([0n, 0n, 0n, 2_000_000n, 4_000_000n]);
      const judge = !config || chance(3) ? Keypair.generate() : config.judge;
      const feeRule: [boolean, string] = [fee > MAX_FEE, "KeeperFeeTooHigh"];
      if (!config) {
        const ix = await w.client.buildInitializeConfigIx({
          authority: authority.publicKey,
          judge: judge.publicKey,
          keeperFeeLamports: fee,
          minStakeLamports: min,
        });
        const denied = broken(
          [authority !== w.bank, "NotUpgradeAuthority"],
          feeRule,
        );
        const run = () => go([ix], authority);
        if (await attempt("config", denied, "initialize", run))
          config = { fee, min, paused: false, judge, at: w.now };
        return;
      }
      const paused = chance(12);
      const ix = await w.client.buildUpdateConfigIx({
        authority: authority.publicKey,
        judge: judge.publicKey,
        keeperFeeLamports: fee,
        minStakeLamports: min,
        paused,
      });
      const denied = broken(
        [authority !== w.bank, "UnauthorizedSigner"],
        feeRule,
      );
      if (await attempt("config", denied, "update", () => go([ix], authority)))
        Object.assign(config, { fee, min, paused, judge });
    },

    async register() {
      const agent = some(people);
      const known = profiles.get(key(agent.publicKey));
      const authority = chance(3) ? stranger(agent) : agent;
      const name = chance(5) ? "n".repeat(65) : `agent ${pick(100)}`;
      const denied = broken(
        [name.length > 64, "AgentNameTooLong"],
        [
          !!known && !known.authority.equals(authority.publicKey),
          "UnauthorizedSigner",
        ],
        [!known && !afford([authority.publicKey, rents.profile]), "Runtime"],
      );
      const ix = await w.client.buildRegisterAgentIx({
        authority: authority.publicKey,
        agent: agent.publicKey,
        name,
      });
      const run = () => go([ix], authority, agent);
      if (!(await attempt("register", denied, name.slice(0, 6), run))) return;
      if (known) {
        known.name = name;
        return;
      }
      credit(authority.publicKey, -rents.profile);
      profiles.set(key(agent.publicKey), {
        authority: authority.publicKey,
        name,
        created: 0n,
        fulfilled: 0n,
        slashed: 0n,
        revoked: 0n,
        stake: 0n,
        slashedLamports: 0n,
        recorded: 0n,
      });
    },

    async createRoot() {
      const lost = oaths.filter((o) => o.closed);
      const again = lost.length && chance(10) ? some(lost) : null;
      const user = again?.user ?? some(people);
      const poor = !again && chance(8);
      const agent =
        again?.agent ??
        (poor ? Keypair.generate() : chance(12) ? user : stranger(user));
      const prefund = !again && !poor && chance(10);
      const id = again?.id ?? drawId();
      const addr = w.oathAddress(user.publicKey, agent.publicKey, id);
      const cap = dollarsOf() * BigInt(2 + pick(4));
      const stake = poor
        ? emptyRent + BigInt(pick(40_000))
        : prefund
          ? BigInt(pick(2000))
          : chance(40)
            ? 0n
            : chance(12)
              ? emptyRent - 5n + BigInt(pick(11))
              : BigInt(1_000_000 + pick(5_000_000));
      const crowd = Array.from(
        { length: 17 },
        () => Keypair.generate().publicKey,
      );
      const twice = [w.shop, w.shop];
      const recipients = chance(25)
        ? some([twice, crowd, []])
        : drawRecipients();
      const t: Terms = {
        cap,
        perTx: chance(14) ? cap + 1n : 1n + BigInt(pick(Number(cap))),
        stake,
        expiry: drawExpiry(),
        types: chance(15) ? [] : drawTypes(),
        recipients,
        sites: drawSites(),
      };
      if (poor) {
        w.svm.airdrop(agent.publicKey, stake);
        await track(agent.publicKey);
      }
      if (prefund) {
        const to = deriveVaultPda(addr)[0];
        await go([
          SystemProgram.transfer({
            fromPubkey: w.bank.publicKey,
            toPubkey: to,
            lamports: emptyRent,
          }),
        ]);
        vaults.set(key(addr), emptyRent);
      }
      const denied = [
        ...termsDenied(t, id, recipients === twice),
        ...broken(
          [user === agent, "AgentIsUser"],
          [taken(addr), "Runtime"],
          [(vaults.get(key(addr)) ?? 0n) + stake < emptyRent, "Runtime"],
          [
            !afford([user.publicKey, rents.oath], [agent.publicKey, stake]),
            "Runtime",
          ],
        ),
      ];
      const { ix } = await w.client.buildCreateOathIx({
        user: user.publicKey,
        agent: agent.publicKey,
        oathId: id,
        terms: termsOf(t),
      });
      const run = () => go([ix], user, agent);
      if (!(await attempt(again ? "reuse" : "create", denied, `${id}`, run)))
        return;
      const o = newOath(t, { addr, user, agent, id });
      oaths.push(o);
      credit(user.publicKey, -rents.oath);
      credit(agent.publicKey, -stake);
      vaults.set(key(addr), (vaults.get(key(addr)) ?? 0n) + stake);
      bump(agent.publicKey, (p) => {
        p.created++;
        p.stake += stake;
      });
      if (!chance(6)) await actions.fund(o);
    },

    async fund(only?: Oath) {
      const roots = existing().filter((o) => !o.parent);
      if (!roots.length) return;
      const o = only ?? some(roots);
      const owner = o.user.publicKey;
      const amount = chance(3) ? usdc(5000) : BigInt(pick(13)) * 1_000_000n;
      const approve = chance(4) ? BigInt(pick(31)) * 1_000_000n : amount;
      const address = key(derivePurse(owner, o.addr));
      const known = purses.get(address);
      const denied = broken(
        [dollars.get(key(owner))! < amount, "Runtime"],
        [!known && !afford([owner, tokenRent]), "Runtime"],
      );
      const ixs = await w.client.buildFundPurseIxs({
        user: owner,
        oath: o.addr,
        mint: w.usd,
        amount,
        approve,
      });
      const run = () => go(ixs, o.user);
      if (!(await attempt("fund", denied, `${amount}/${approve}`, run))) return;
      if (!known) credit(owner, -tokenRent);
      const purse = known ?? {
        root: o,
        balance: 0n,
        approved: 0n,
        delegate: null,
      };
      purses.set(address, purse);
      purse.balance += amount;
      purse.delegate = o.addr;
      purse.approved = approve;
      dollars.set(key(owner), dollars.get(key(owner))! - amount);
    },

    async withdraw() {
      const held = [...purses.values()].filter((p) => p.balance > 0n);
      if (!held.length) return;
      const p = some(held);
      const amount = 1n + BigInt(pick(Number(p.balance)));
      const ixs = await w.client.buildWithdrawIxs({
        user: p.root.user.publicKey,
        oath: p.root.addr,
        amount,
      });
      await attempt("withdraw", [], `${amount}`, () => go(ixs, p.root.user));
      p.balance -= amount;
      const owner = key(p.root.user.publicKey);
      dollars.set(owner, dollars.get(owner)! + amount);
    },

    async pay() {
      if (!oaths.length) return;
      const o = randomOath((x) => active(x) && x.types.includes("Payment"));
      const root = above(o).at(-1) ?? o;
      const a = drawAim(o, "Payment", true);
      const given = drawChain(o);
      const signer = chance(12) ? stranger(o.agent) : o.agent;
      const other =
        chance(8) && purses.size ? some([...purses.values()]).root : root;
      const address = derivePurse(other.user.publicKey, other.addr);
      const purse = purses.get(key(address));
      const denied = [
        ...actionDenied(o, a),
        ...chainDenied(o, given),
        ...broken(
          [signer !== o.agent, "UnauthorizedSigner"],
          [!purse, "Account"],
          [!!purse && other.user !== root.user, "WrongPurseOwner"],
          [!!purse && !purse.delegate?.equals(root.addr), "PurseNotApproved"],
          [
            !!purse && (a.amount > purse.balance || a.amount > purse.approved),
            "Runtime",
          ],
        ),
      ];
      const ix = await w.client.buildPayIx({
        agent: signer.publicKey,
        oath: o.addr,
        purse: address,
        mint: w.usd,
        recipient: a.recipient,
        amount: a.amount,
        domain: a.domain,
        merkleProof: a.proof,
        chain: asChain(given),
      });
      const detail = `${a.amount} at depth ${o.depth}`;
      if (!(await attempt("pay", denied, detail, () => go([ix], signer))))
        return;
      performed(o, a);
      purse!.balance -= a.amount;
      purse!.approved -= a.amount;
      if (purse!.approved === 0n) purse!.delegate = null;
      dollars.set(key(a.recipient), dollars.get(key(a.recipient))! + a.amount);
    },

    async record() {
      if (!oaths.length) return;
      const o = randomOath(active);
      const kind = chance(3) ? some(ACTION_TYPES) : some(o.types);
      const a = drawAim(o, kind, false);
      const given = drawChain(o);
      const signer = chance(12) ? stranger(o.agent) : o.agent;
      const denied = [
        ...actionDenied(o, a),
        ...chainDenied(o, given),
        ...broken([signer !== o.agent, "UnauthorizedSigner"]),
      ];
      const ix = await w.client.buildRecordActionIx({
        agent: signer.publicKey,
        oath: o.addr,
        chain: asChain(given),
        actionType: a.kind,
        recipient: a.recipient,
        amount: a.amount,
        domain: a.domain,
        merkleProof: a.proof,
      });
      const run = () => go([ix], signer);
      if (await attempt("record", denied, `${a.kind} ${a.amount}`, run))
        performed(o, a);
    },

    async receipt() {
      if (!oaths.length) return;
      const o = randomOath(active);
      const kind = chance(3) ? some(ACTION_TYPES) : some(o.types);
      const a = drawAim(o, kind, false);
      const given = drawChain(o);
      const seq = chance(8)
        ? some([0, o.actions, o.actions + 2])
        : o.actions + 1;
      const there = receipts.has(`${key(o.addr)}:${seq}`);
      const denied = [
        ...actionDenied(o, a),
        ...chainDenied(o, given),
        ...broken(
          [seq !== o.actions + 1, "InvalidReceiptSequence"],
          [there, "Runtime"],
          [!afford([o.agent.publicKey, rents.receipt]), "Runtime"],
        ),
      ];
      const { ix, receipt } = await w.client.buildRecordActionWithReceiptIx({
        agent: o.agent.publicKey,
        oath: o.addr,
        chain: asChain(given),
        expectedSeq: seq,
        actionType: a.kind,
        recipient: a.recipient,
        amount: a.amount,
        domain: a.domain,
        merkleProof: a.proof,
      });
      const run = () => go([ix], o.agent);
      const worked = await attempt("receipt", denied, `${a.kind} #${seq}`, run);
      const exists = !!(await w.connection.getAccountInfo(receipt));
      expect(exists, `seed ${seed}: receipt #${seq} exists`).toBe(
        worked || there,
      );
      if (!worked) return;
      performed(o, a);
      credit(o.agent.publicKey, -rents.receipt);
      receipts.set(`${key(o.addr)}:${seq}`, { oath: o, aim: a, at: w.now });
    },

    async delegate() {
      if (!oaths.length) return;
      const parent = randomOath(
        (o) => active(o) && o.types.includes("Delegate") && o.depth < MAX_DEPTH,
      );
      const delegator = chance(10) ? stranger(parent.agent) : parent.agent;
      const poor = chance(8);
      const sub = poor ? Keypair.generate() : some(people);
      const id = drawId();
      const addr = w.oathAddress(delegator.publicKey, sub.publicKey, id);
      const free = unspent(parent);
      const cap = chance(6) ? free + 1n : 1n + BigInt(pick(Number(free) || 1));
      const stake = poor
        ? emptyRent + BigInt(pick(40_000))
        : chance(12)
          ? emptyRent - 5n + BigInt(pick(11))
          : BigInt(1_000_000 + pick(5_000_000));
      const expiry = chance(8)
        ? parent.expiry + 1
        : chance(20)
          ? drawExpiry()
          : w.now + 1 + pick(Math.max(1, parent.expiry - w.now));
      let sites = drawSites();
      let proof: Uint8Array[] = [];
      let narrowed = true;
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
        try {
          if (sites) proof = treeOf(parent.sites).narrow(sites).proof;
          else narrowed = false;
        } catch {
          narrowed = false;
        }
      }
      const t: Terms = {
        cap,
        perTx: chance(8)
          ? parent.perTx + 1n
          : 1n + BigInt(pick(Number(smaller(cap, parent.perTx)))),
        stake,
        expiry,
        types: chance(6) ? drawTypes() : parent.types.filter(() => !chance(4)),
        recipients: chance(6)
          ? drawRecipients()
          : parent.recipients.filter(() => !chance(3)),
        sites,
      };
      const given = drawChain(parent);
      if (poor) {
        w.svm.airdrop(sub.publicKey, stake);
        await track(sub.publicKey);
      }
      const inside =
        narrowed &&
        t.cap <= free &&
        t.perTx <= parent.perTx &&
        t.expiry <= parent.expiry &&
        t.types.every((x) => parent.types.includes(x)) &&
        t.recipients.every((r) => parent.recipients.some((p) => p.equals(r)));
      const denied = [
        ...broken(
          [parent.closed, "Account"],
          [delegator !== parent.agent, "UnauthorizedSigner"],
          [parent.status !== "Active", "OathNotActive"],
          [w.now >= parent.expiry, "OathExpired"],
          [!parent.types.includes("Delegate"), "UnauthorizedActionType"],
          [parent.depth >= MAX_DEPTH, "DelegationDepthExceeded"],
          [!inside, "DelegationScopeExceeded"],
          [taken(addr), "Runtime"],
          [stake < emptyRent, "Runtime"],
          [
            !afford([delegator.publicKey, rents.oath], [sub.publicKey, stake]),
            "Runtime",
          ],
        ),
        ...chainDenied(parent, given),
        ...termsDenied(t, id, false),
      ];
      const { ix } = await w.client.buildDelegateOathIx({
        delegator: delegator.publicKey,
        subAgent: sub.publicKey,
        parentOath: parent.addr,
        chain: asChain(given),
        oathId: id,
        terms: termsOf(t),
        domainsProof: proof,
      });
      const run = () => go([ix], delegator, sub);
      const detail = `d${parent.depth + 1} ${cap}`;
      if (!(await attempt("delegate", denied, detail, run))) return;
      parent.spent += cap;
      oaths.push(
        newOath(t, {
          addr,
          user: delegator,
          agent: sub,
          id,
          parent,
          depth: parent.depth + 1,
        }),
      );
      credit(delegator.publicKey, -rents.oath);
      credit(sub.publicKey, -stake);
      vaults.set(key(addr), stake);
      bump(sub.publicKey, (p) => {
        p.created++;
        p.stake += stake;
      });
    },

    async settle(forced?: Oath) {
      const subs = oaths.filter((o) => o.parent);
      if (!subs.length) return;
      const child = forced ?? some(subs);
      const parent = child.parent!;
      const named = !forced && chance(5) ? some(oaths) : parent;
      const denied = broken(
        [child.closed || named.closed, "Account"],
        [named !== parent, "BrokenDelegationChain"],
        [active(child) && active(parent), "DelegationStillActive"],
      );
      const ix = await w.client.buildSettleDelegationIx({
        oathPda: child.addr,
        parent: named.addr,
      });
      const run = () => go([ix]);
      if (!(await attempt("settle", denied, `d${child.depth}`, run))) return;
      if (unspent(child) > child.returned) count("budget came back");
      parent.spent -= unspent(child) - child.returned;
      child.returned = unspent(child);
    },

    async end(forced?: Oath, how?: "revoke" | "fulfill" | "expire") {
      if (!oaths.length) return;
      const o = forced ?? randomOath(active);
      how ??= some(["revoke", "fulfill", "expire"]);
      if (!forced && o.status !== "Active" && !chance(3)) return;
      const by = how === "expire" || chance(5) ? stranger(o.user) : o.user;
      const denied = broken(
        [o.closed, "Account"],
        [how !== "expire" && by !== o.user, "UnauthorizedSigner"],
        [o.status !== "Active", "OathNotActive"],
        [how === "expire" && w.now < o.expiry, "OathNotExpired"],
        [how === "expire" && w.now < o.expiry + DAY, "ClaimWindowOpen"],
      );
      const named = { ...parties(o), user: by.publicKey };
      const ix =
        how === "revoke"
          ? await w.client.buildRevokeOathIx(named)
          : how === "fulfill"
            ? await w.client.buildFulfillOathIx(named)
            : await w.client.buildExpireOathIx({
                ...named,
                keeper: by.publicKey,
              });
      const run = () => go([ix], by);
      if (!(await attempt(how, denied, `d${o.depth}`, run))) return;
      const held = vaults.get(key(o.addr))!;
      let fee = 0n;
      if (how === "expire") {
        fee = canTake(o.agent.publicKey, held - o.fee) ? o.fee : 0n;
        if (fee < o.fee) count("fee waived");
        credit(by.publicKey, fee);
      }
      const back = canTake(o.agent.publicKey, held - fee) ? held - fee : 0n;
      credit(o.agent.publicKey, back);
      vaults.set(key(o.addr), held - fee - back);
      if (held - fee > back) count("stake left for the user");
      o.status =
        how === "revoke"
          ? "Revoked"
          : how === "fulfill"
            ? "Fulfilled"
            : "Expired";
      bump(o.agent.publicKey, (p) => {
        if (how === "revoke") p.revoked++;
        if (how === "fulfill") {
          p.fulfilled++;
          p.recorded += BigInt(o.actions);
        }
      });
    },

    async slash() {
      if (!oaths.length) return;
      const o = randomOath(active);
      const held = vaults.get(key(o.addr)) ?? 0n;
      const amount = chance(8)
        ? 0n
        : chance(8)
          ? held + 1n
          : 1n + BigInt(pick(Number(held) || 1));
      const judge = config && !chance(10) ? config.judge : Keypair.generate();
      const at = config && !chance(10) ? config.at : w.now - 1 - pick(100);
      const signed = chance(10) ? amount + 1n : amount;
      const signedFor = chance(10) ? some(oaths).addr : o.addr;
      const evidenceHash = new Uint8Array(32).fill(pick(255));
      const rulingValid =
        !!config &&
        judge === config.judge &&
        at === config.at &&
        signed === amount &&
        signedFor.equals(o.addr);
      const denied = broken(
        [!config || o.closed, "Account"],
        [o.status !== "Active", "OathNotActive"],
        [w.now >= o.expiry + DAY, "ClaimWindowClosed"],
        [amount === 0n || amount > held, "InvalidSlashAmount"],
        [!rulingValid, "InvalidSlashProof"],
      );
      const [, slash] = await ruler.client.buildSlashIxs({
        ...parties(o),
        slasher: w.bank.publicKey,
        amount,
        evidenceHash,
        judgeSecretKey: judge.secretKey,
      });
      const ruling = buildSlashSignatureIx(
        { initializedAt: at, oath: signedFor, amount: signed, evidenceHash },
        { judgeSecretKey: judge.secretKey },
      );
      const run = () => go([ruling, slash]);
      if (!(await attempt("slash", denied, `${amount}/${held}`, run))) return;
      const back = canTake(o.agent.publicKey, held - amount)
        ? held - amount
        : 0n;
      credit(o.user.publicKey, held - back);
      credit(o.agent.publicKey, back);
      vaults.set(key(o.addr), 0n);
      o.status = "Slashed";
      bump(o.agent.publicKey, (p) => {
        p.slashed++;
        p.slashedLamports += held - back;
      });
    },

    async close(forced?: Oath) {
      if (!oaths.length) return;
      const ready = existing().filter(
        (o) => o.status !== "Active" && !idIsCurrent(o.id),
      );
      const o =
        forced ?? (ready.length && !chance(4) ? some(ready) : some(oaths));
      const by = !forced && chance(10) ? stranger(o.user) : o.user;
      const denied = broken(
        [o.closed, "Account"],
        [by !== o.user, "UnauthorizedSigner"],
        [o.status === "Active", "OathNotTerminal"],
        [idIsCurrent(o.id), "TooSoonToClose"],
      );
      const ix = await w.client.buildCloseOathIx({
        oathPda: o.addr,
        user: by.publicKey,
      });
      const run = () => go([ix], by);
      if (!(await attempt("close", denied, `d${o.depth} ${o.status}`, run)))
        return;
      if (o.parent && o.returned < unspent(o)) count("closed before settling");
      credit(o.user.publicKey, vaults.get(key(o.addr))! + rents.oath);
      vaults.set(key(o.addr), 0n);
      o.closed = true;
    },

    async extend() {
      if (!oaths.length) return;
      const o = randomOath((x) => active(x) && !x.parent);
      const by = chance(10) ? stranger(o.user) : o.user;
      const agentSigns = chance(5)
        ? "stranger"
        : chance(8)
          ? "nobody"
          : "agent";
      const newExpiry = chance(2)
        ? null
        : o.expiry +
          (chance(5) ? 0 : 1 + pick(5 * HOUR)) +
          (chance(20) ? MAX_LIFE : 0);
      const newCap = chance(2)
        ? null
        : o.cap + (chance(5) ? -1n : BigInt(pick(500)) * 10_000n);
      const newPerTx = chance(2)
        ? null
        : o.perTx + (chance(5) ? -1n : BigInt(pick(300)) * 10_000n);
      const extra = chance(2)
        ? []
        : Array.from({ length: 1 + pick(chance(8) ? 8 : 2) }, () =>
            chance(2) ? some(pool) : Keypair.generate().publicKey,
          );
      const cap = newCap ?? o.cap;
      const recipients = [...o.recipients];
      let overflow = false;
      for (const r of extra) {
        if (recipients.some((x) => x.equals(r))) continue;
        if (recipients.length >= MAX_RECIPIENTS) overflow = true;
        else recipients.push(r);
      }
      const changes =
        newExpiry !== null ||
        newCap !== null ||
        newPerTx !== null ||
        recipients.length > o.recipients.length;
      const denied = broken(
        [o.closed, "Account"],
        [by !== o.user, "UnauthorizedSigner"],
        [!!o.parent, "DelegatedOath"],
        [newExpiry !== null && agentSigns !== "agent", "UnauthorizedSigner"],
        [o.status !== "Active", "OathNotActive"],
        [w.now >= o.expiry, "OathExpired"],
        [newExpiry !== null && newExpiry <= o.expiry, "InvalidExtension"],
        [newExpiry !== null && newExpiry - w.now > MAX_LIFE, "ExpiryTooFar"],
        [newCap !== null && newCap < o.cap, "InvalidExtension"],
        [
          newPerTx !== null && (newPerTx < o.perTx || newPerTx > cap),
          "InvalidCaps",
        ],
        [overflow, "TooManyRecipients"],
        [!changes, "InvalidExtension"],
      );
      const namedAgent =
        agentSigns === "nobody"
          ? undefined
          : agentSigns === "agent"
            ? o.agent
            : stranger(o.agent);
      const ix = await w.client.buildExtendOathIx({
        user: by.publicKey,
        oath: o.addr,
        agent: namedAgent?.publicKey,
        newExpiry,
        newSpendCap: newCap,
        newPerTxCap: newPerTx,
        additionalRecipients: extra,
      });
      const run = () => go([ix], by, ...(namedAgent ? [namedAgent] : []));
      if (!(await attempt("extend", denied, `d${o.depth}`, run))) return;
      if (newExpiry !== null) o.expiry = newExpiry;
      if (newPerTx !== null) o.perTx = newPerTx;
      o.cap = cap;
      o.recipients = recipients;
    },

    async donate() {
      const o = some(
        existing().filter((x) => vaults.get(key(x.addr))! >= emptyRent),
      );
      if (!o) return;
      const given = BigInt(1 + pick(5000));
      await go([
        SystemProgram.transfer({
          fromPubkey: w.bank.publicKey,
          toPubkey: deriveVaultPda(o.addr)[0],
          lamports: given,
        }),
      ]);
      vaults.set(key(o.addr), vaults.get(key(o.addr))! + given);
    },

    async wait() {
      const edges = oaths.flatMap((o) => {
        const born = Number(o.id / 1000n);
        return [
          o.expiry - 1,
          o.expiry,
          o.expiry + DAY - 1,
          o.expiry + DAY,
          born + ID_SLACK,
          born + ID_SLACK + 1,
        ];
      });
      const later = edges.filter((t) => t > w.now).sort((a, b) => a - b);
      if (later.length && chance(5))
        w.setTime(chance(5) ? some(later) : later[0]!);
      else w.advance(1 + pick(HOUR));
      log.push(`${w.now} wait`);
    },
  };

  const weights: (keyof typeof actions)[] = [
    ...Array<"pay">(10).fill("pay"),
    ...Array<"delegate">(8).fill("delegate"),
    ...Array<"createRoot">(7).fill("createRoot"),
    ...Array<"fund">(3).fill("fund"),
    ...Array<"settle">(8).fill("settle"),
    ...Array<"record">(3).fill("record"),
    ...Array<"receipt">(3).fill("receipt"),
    ...Array<"extend">(2).fill("extend"),
    ...Array<"end">(5).fill("end"),
    ...Array<"close">(4).fill("close"),
    ...Array<"slash">(2).fill("slash"),
    ...Array<"wait">(6).fill("wait"),
    "withdraw",
    "register",
    "register",
    "config",
    "config",
    "donate",
  ];

  const agree = (
    what: string,
    actual: unknown,
    wanted: unknown,
    step: number,
  ) => {
    try {
      expect(actual).toEqual(wanted);
    } catch (err) {
      throw new Disagreement(
        `seed ${seed}, step ${step}: ${what}\n${(err as Error).message}\n  last steps:\n    ${recent()}`,
      );
    }
  };

  const check = async (step: number) => {
    for (const o of oaths) {
      const c = await w.client.fetchOath(o.addr);
      if (o.closed) agree("a closed oath is gone", c, null, step);
      else
        agree(`oath d${o.depth} ${key(o.addr)}`, onChain(c!), inModel(o), step);
      const vault = await w.connection.getBalance(deriveVaultPda(o.addr)[0]);
      agree(
        `vault of ${key(o.addr)}`,
        BigInt(vault),
        vaults.get(key(o.addr)),
        step,
      );
    }
    for (const [address, p] of purses) {
      const at = new PublicKey(address);
      const t = unpackAccount(at, await w.connection.getAccountInfo(at));
      agree(
        `purse of ${key(p.root.addr)}`,
        [
          t.amount,
          t.delegate && key(t.delegate),
          t.delegate && t.delegatedAmount,
        ],
        [p.balance, p.delegate && key(p.delegate), p.delegate && p.approved],
        step,
      );
    }
    for (const [k, n] of dollars)
      agree(`dollars of ${k}`, await w.dollars(new PublicKey(k)), n, step);
    for (const [k, n] of lamports) {
      const now = await w.connection.getBalance(new PublicKey(k));
      agree(`lamports of ${k}`, BigInt(now), n, step);
    }
    for (const [k, r] of receipts) {
      const seq = Number(k.split(":")[1]);
      const c = (await w.client.fetchActionReceipt(r.oath.addr, seq))!;
      agree(
        `receipt ${k}`,
        [
          key(c.oath),
          c.seq,
          c.actionType,
          key(c.recipient),
          c.amount,
          c.recordedAt,
        ],
        [
          key(r.oath.addr),
          seq,
          r.aim.kind,
          key(r.aim.recipient),
          r.aim.amount,
          r.at,
        ],
        step,
      );
    }
    for (const [k, p] of profiles) {
      const c = (await w.client.fetchAgentProfile(new PublicKey(k)))!;
      agree(
        `profile of ${k}`,
        [
          key(c.authority),
          c.name,
          c.oathsCreated,
          c.oathsFulfilled,
          c.oathsSlashed,
          c.oathsRevoked,
          c.totalStakeLamports,
          c.totalSlashedLamports,
          c.totalActionsRecorded,
        ],
        [
          key(p.authority),
          p.name,
          p.created,
          p.fulfilled,
          p.slashed,
          p.revoked,
          p.stake,
          p.slashedLamports,
          p.recorded,
        ],
        step,
      );
    }
    const c = await w.client.fetchConfig();
    agree(
      "config",
      c && [
        c.keeperFeeLamports,
        c.minStakeLamports,
        c.paused,
        key(c.oraclePubkey),
        c.initializedAt,
      ],
      config && [
        config.fee,
        config.min,
        config.paused,
        key(config.judge.publicKey),
        config.at,
      ],
      step,
    );
  };

  /**
   * Let everything run out, then check the promises that need the whole story:
   * once every sub-oath is settled an oath has used exactly what was done under
   * it, and every stake has gone to the agent or the user, none stuck.
   */
  const finish = async () => {
    w.setTime(Math.max(w.now, ...existing().map((o) => o.expiry)) + DAY + 1);
    for (const o of existing())
      if (o.status === "Active") await actions.end(o, "expire");
    const subs = existing().filter((o) => o.parent && !o.parent.closed);
    for (let round = 0; round <= MAX_DEPTH; round++) {
      for (let i = subs.length - 1; i > 0; i--) {
        const j = pick(i + 1);
        [subs[i], subs[j]] = [subs[j]!, subs[i]!];
      }
      for (const o of subs) await actions.settle(o);
    }
    const whole = (o: Oath): boolean =>
      below(o).every((c) => !c.closed && whole(c));
    for (const o of existing().filter(whole)) {
      const { spent } = await w.oath(o.addr);
      agree(
        `everything under d${o.depth} counted once`,
        spent,
        subtreeActed(o),
        -1,
      );
    }
    w.advance(2 * ID_SLACK + 2);
    for (const o of existing()) await actions.close(o);
    for (const o of oaths)
      agree("no stake is left in a vault", vaults.get(key(o.addr)), 0n, -1);
    await check(-1);
  };

  if (!chance(5)) await actions.config();
  for (let i = 0; i < steps; i++) {
    for (const p of people) {
      if (balance(p.publicKey) >= 2_000_000_000n) continue;
      w.svm.airdrop(p.publicKey, 10_000_000_000n);
      credit(p.publicKey, 10_000_000_000n);
    }
    await actions[some(weights)]();
    await check(i);
    await new Promise((resolve) => setImmediate(resolve));
  }
  await finish();
  return seen;
}

/** What the chain asks to keep an oath, a receipt and an agent's profile, read from one of each. */
async function learnRents(w: World): Promise<Rents> {
  const agent = w.wallet();
  const oath = await w.createOath();
  const { ix, receipt } = await w.client.buildRecordActionWithReceiptIx({
    agent: w.agent.publicKey,
    oath,
    expectedSeq: 1,
    actionType: "Payment",
    recipient: w.shop,
    amount: 1n,
  });
  await w.client.send([ix], [w.agent]);
  await w.client.send(
    [
      await w.client.buildRegisterAgentIx({
        authority: agent.publicKey,
        agent: agent.publicKey,
        name: "rent",
      }),
    ],
    [agent],
  );
  const { pda } = (await w.client.fetchAgentProfile(agent.publicKey))!;
  const rent = async (account: PublicKey) =>
    BigInt(
      await w.connection.getMinimumBalanceForRentExemption(
        (await w.connection.getAccountInfo(account))!.data.length,
      ),
    );
  return {
    oath: await rent(oath),
    receipt: await rent(receipt),
    profile: await rent(pda),
  };
}

describe("a model of the whole life of oaths", () => {
  let ruler: World;
  let rents: Rents;
  beforeAll(async () => {
    ruler = await World.start();
    ruler.setUpgradeAuthority(ruler.bank.publicKey);
    await ruler.client.send(
      [
        await ruler.client.buildInitializeConfigIx({
          authority: ruler.bank.publicKey,
          judge: Keypair.generate().publicKey,
          keeperFeeLamports: 0n,
          minStakeLamports: 0n,
        }),
      ],
      [ruler.bank],
    );
    rents = await learnRents(ruler);
  });

  it("never disagrees with the chain", async () => {
    const totals: Record<string, number> = {};
    const started = Date.now();
    let runs = 0;
    const enough = () =>
      SECONDS ? Date.now() - started > SECONDS * 1000 : runs === SEEDS;
    do {
      const seen = await play((ONE_SEED ?? FROM) + runs, STEPS, ruler, rents);
      runs++;
      for (const [k, v] of Object.entries(seen))
        totals[k] = (totals[k] ?? 0) + v;
    } while (ONE_SEED === null && !enough());
    if (SECONDS) console.log(`${runs} seeds`, JSON.stringify(totals, null, 1));
    if (ONE_SEED !== null) return;
    for (const kind of KINDS) {
      expect(
        totals[`${kind} ok`] ?? 0,
        `${kind} worked`,
      ).toBeGreaterThanOrEqual(2);
      expect(
        totals[`${kind} no`] ?? 0,
        `${kind} refused`,
      ).toBeGreaterThanOrEqual(2);
    }
    expect(totals["reuse no"] ?? 0, "reused ids").toBeGreaterThan(0);
  }, 900_000);
});
