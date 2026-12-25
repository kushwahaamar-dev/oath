import { Sandbox } from "@oath-protocol/sandbox";
import {
  DEFAULT_PROGRAM_ID,
  type OathAccountView,
  oathTerms,
  usdc,
} from "@oath-protocol/sdk";
import {
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { planChores } from "../src/commands/keep.js";
import { GENESIS, type Deps, writeKeypair } from "../src/context.js";
import { run } from "../src/run.js";
import { sentence } from "../src/sentence.js";

const DAY = 86_400;
const shop = Keypair.generate().publicKey;
const thief = Keypair.generate().publicKey;

let sandbox: Sandbox;
let home: string;
let userFile: string;
let user: Keypair;

function saveKey(name: string, key: Keypair) {
  const path = join(home, name);
  writeFileSync(path, JSON.stringify(Array.from(key.secretKey)));
  return path;
}

interface Run {
  code: number;
  out: string;
  err: string;
}

async function oath(args: string[], extra: Partial<Deps> = {}): Promise<Run> {
  let out = "";
  let err = "";
  const deps: Deps = {
    connect: () => sandbox.connection,
    now: () => sandbox.now,
    out: (t) => void (out += `${t}\n`),
    err: (t) => void (err += `${t}\n`),
    env: {},
    home,
    ...extra,
  };
  const code = await run([...args, "--keypair", userFile], deps);
  return { code, out: out.trim(), err: err.trim() };
}

async function json<T>(args: string[]): Promise<T> {
  const result = await oath([...args, "--json"]);
  expect(result.err, result.out).toBe("");
  return JSON.parse(result.out) as T;
}

beforeEach(() => {
  sandbox = new Sandbox();
  home = mkdtempSync(join(tmpdir(), "oath-cli-"));
  user = sandbox.wallet(20);
  userFile = saveKey("user.json", user);
});

interface Opened {
  oath: string;
  agent: string;
  agentKeyFile: string;
  purse: string;
  mint: string;
  mcp: { mcpServers: { oath: { env: Record<string, string> } } };
}

const NEW = [
  "new",
  "--test-dollars",
  "--budget",
  "20",
  "--each",
  "5",
  "--days",
  "7",
  "--pay",
  shop.toBase58(),
];
const open = (...more: string[]) => json<Opened>([...NEW, ...more]);

const onChain = async (address: string) =>
  (await sandbox.client.fetchOath(new PublicKey(address)))!;

const dollars = async (mint: string, owner: PublicKey) => {
  const ata = getAssociatedTokenAddressSync(new PublicKey(mint), owner, true);
  const info = await sandbox.connection.getAccountInfo(ata);
  if (!info) return null;
  return BigInt(
    (await sandbox.connection.getTokenAccountBalance(ata)).value.amount,
  );
};

/** Step in just before each transaction is sent. Returns how to stop. */
function beforeSending(act: (tx: Transaction) => void | Promise<void>) {
  const { connection } = sandbox;
  const real = connection.sendRawTransaction;
  connection.sendRawTransaction = async (raw) => {
    await act(Transaction.from(raw as Uint8Array));
    return real.call(connection, raw);
  };
  return () => void (connection.sendRawTransaction = real);
}

const agentOf = (opened: Opened) =>
  Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(readFileSync(opened.agentKeyFile, "utf8"))),
  );

describe("oath new", () => {
  it("opens an oath and a purse the user owns, and writes a key only the user can read", async () => {
    const opened = await open("--website", "shop.example");
    const view = await onChain(opened.oath);
    expect(view).toMatchObject({
      spendCap: usdc(20),
      perTxCap: usdc(5),
      status: "Active",
    });
    expect(view.user.equals(user.publicKey)).toBe(true);
    expect(view.allowedRecipients.map(String)).toEqual([shop.toBase58()]);
    expect(view.allowedActionTypes).toEqual(["Payment"]);
    expect(view.expiry - sandbox.now).toBe(7 * DAY);

    const purse = await sandbox.client.fetchPurse(
      user.publicKey,
      new PublicKey(opened.oath),
    );
    expect(purse).toMatchObject({ balance: usdc(20), approved: usdc(20) });
    expect(purse!.owner.equals(user.publicKey)).toBe(true);
    // The recipient can be paid straight away.
    expect(await dollars(opened.mint, shop)).toBe(0n);

    expect(statSync(opened.agentKeyFile).mode & 0o777).toBe(0o600);
    expect(agentOf(opened).publicKey.toBase58()).toBe(opened.agent);
    expect(opened.mcp.mcpServers.oath.env).toMatchObject({
      OATH_ADDRESS: opened.oath,
      OATH_AGENT_KEY: opened.agentKeyFile,
      OATH_WEBSITES: "shop.example",
    });
  });

  it("allows helpers only when asked", async () => {
    expect((await onChain((await open()).oath)).allowedActionTypes).toEqual([
      "Payment",
    ]);
    const helpful = await open("--allow-helpers");
    expect((await onChain(helpful.oath)).allowedActionTypes).toEqual([
      "Payment",
      "Delegate",
    ]);
  });

  it("uses the agent key file it is given, and makes one if there is none", async () => {
    const path = join(home, "mine.json");
    const first = await open("--agent-key", path);
    expect(first.agentKeyFile).toBe(path);
    const second = await open("--agent-key", path);
    expect(second.agent).toBe(first.agent);
  });

  it("prints the configuration to paste, in words", async () => {
    const result = await oath(NEW);
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/Oath \w+ is open/);
    expect(result.out).toContain('"command": "npx"');
    expect(result.out).toContain("oath-mcp.tgz");
    expect(result.out).toContain("OATH_ADDRESS");
  });

  it.each([
    [["new", "--bogus"], /^Unknown option --bogus\./],
    [
      [...NEW, "--budget", "abc"],
      /^--budget must be an amount above zero.*"abc"/,
    ],
    [[...NEW, "--budget=-5"], /^--budget must be an amount/],
    [
      [...NEW, "--each", "30"],
      /^--each \(\$30\.00\) cannot be more than --budget/,
    ],
    [[...NEW, "--days", "0"], /^--days must be a number above zero/],
    [
      [...NEW, "--pay", "not-an-address"],
      /^--pay "not-an-address" is not a Solana address\./,
    ],
    [
      [...NEW, "--mint", shop.toBase58()],
      /^Use either --mint or --test-dollars/,
    ],
    [["new", "--budget", "5"], /^--pay is required/],
    [
      ["new", "--pay", shop.toBase58(), "--budget"],
      /^--budget needs a value\./,
    ],
    [["show", "nope"], /^The oath "nope" is not a Solana address\./],
    [["show"], /^Missing oath\./],
    [["frobnicate"], /^"frobnicate" is not a command\./],
  ])("says one clear sentence for %j", async (args, message) => {
    const result = await oath(args);
    expect(result.code).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toMatch(message);
    expect(result.err.split("\n")).toHaveLength(1);
  });

  it("will not make test dollars on mainnet", async () => {
    const mainnet = Object.create(
      sandbox.connection,
    ) as typeof sandbox.connection;
    mainnet.getGenesisHash = async () => GENESIS.mainnet;
    const result = await oath(NEW, { connect: () => mainnet });
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/only works on devnet or a local chain/);
  });

  it("stops before sending anything if the wallet cannot cover the budget", async () => {
    const poor = sandbox.wallet(1);
    userFile = saveKey("poor.json", poor);
    const result = await oath([...NEW, "--stake", "5"]);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/holds 1 SOL/);
  });

  it("turns away a huge --days before it sends anything", async () => {
    const before = await sandbox.connection.getBalance(user.publicKey);
    const result = await oath([...NEW, "--days", "99999999999"]);
    expect(result.code).toBe(1);
    expect(result.err).toBe('--days can be at most 365. Got "99999999999".');
    expect(await sandbox.connection.getBalance(user.publicKey)).toBe(before);
    expect(await oath(["list"])).toMatchObject({
      out: `${user.publicKey.toBase58()} has no oaths on this chain.`,
    });
  });

  it.each([
    [["new", ...NEW.slice(1), "--days", "-3"], '"-3" is below zero'],
    [["add", "SomeOath", "-5"], '"-5" is below zero'],
  ])("explains a negative number: %j", async (args, message) => {
    const result = await oath(args);
    expect(result.code).toBe(1);
    expect(result.err).toContain(message);
  });

  it("can run for a year, the longest it offers", async () => {
    const opened = await open("--days", "365");
    const view = await onChain(opened.oath);
    expect(view.expiry - sandbox.now).toBe(365 * DAY);
  });

  it("asks the chain how small a stake can be", async () => {
    const least = await sandbox.connection.getMinimumBalanceForRentExemption(0);
    const sol = (lamports: number) => (lamports / 1e9).toFixed(9);
    const refused = await oath([...NEW, "--stake", sol(least - 1)]);
    expect(refused.err).toBe(`--stake must be at least ${least / 1e9} SOL.`);
    const opened = await open("--stake", sol(least));
    expect((await onChain(opened.oath)).stakeAmount).toBe(BigInt(least));
  });

  it("will not use the owner's own wallet key as the agent's key", async () => {
    const before = await sandbox.connection.getBalance(user.publicKey);
    const result = await oath([...NEW, "--agent-key", userFile]);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/is your own wallet key/);
    expect(await sandbox.connection.getBalance(user.publicKey)).toBe(before);
  });

  it("leaves test dollars in the wallet so that oath add can be tried", async () => {
    const opened = await open();
    expect(await dollars(opened.mint, user.publicKey)).toBe(usdc(180));
    const added = await oath(["add", opened.oath, "5"]);
    expect(added.code, added.err).toBe(0);
  });

  it("names the oath when it fails part way, so that oath end can be run", async () => {
    // The test dollars are minted, then the oath is opened. The third fails.
    let sent = 0;
    const restore = beforeSending(() => {
      if (++sent === 3) throw new Error("the node went away");
    });
    const result = await oath(NEW);
    expect(result.code).toBe(1);
    const [oathAddress] = (
      await sandbox.client.fetchOathsByUser(user.publicKey)
    ).map((o) => o.oathPda.toBase58());
    expect(result.err).toContain("the node went away");
    expect(result.err).toContain(`The oath ${oathAddress} was opened`);
    expect(result.err).toContain(`oath end ${oathAddress}`);
    restore();
    const ended = await oath(["end", oathAddress!]);
    expect(ended.code, ended.err).toBe(0);
  });

  it("says which file is not a keypair when the numbers are wrong", async () => {
    const bad = join(home, "bad.json");
    writeFileSync(bad, JSON.stringify(Array(64).fill(1)));
    const result = await oath([...NEW, "--agent-key", bad]);
    expect(result.err).toContain(bad);
    expect(result.err).toMatch(/not a valid keypair/);
  });

  it("never overwrites a key file", () => {
    const path = join(home, "keep-me.json");
    writeFileSync(path, "precious");
    expect(() => writeKeypair(path, Keypair.generate())).toThrow(/EEXIST/);
    expect(readFileSync(path, "utf8")).toBe("precious");
  });

  it("says which address cannot be reached", async () => {
    const result = await oath(["list", "--url", "http://127.0.0.1:1"], {
      connect: (url) => new Connection(url),
    });
    expect(result.err).toMatch(
      /Cannot reach the chain at http:\/\/127\.0\.0\.1:1/,
    );
  });
});

describe("what a failed transaction is called", () => {
  it.each([
    [
      "Simulation failed. \nMessage: Transaction simulation failed: Blockhash not found. \nLogs: \n[].",
      "Transaction simulation failed: Blockhash not found.",
    ],
    [
      `Transaction ${"5".repeat(88)} resulted in an error. \nIt was too big. Logs: \n[].`,
      "It was too big. Logs:",
    ],
    ["the node went away", "the node went away"],
    [
      "Simulation failed. \nMessage: Transaction simulation failed: Error processing Instruction 0: custom program error: 0xb. ",
      "Someone sent money to the purse at the same moment, so it could not be closed. Run this again.",
    ],
  ])("%j", (message, said) => {
    expect(sentence(new Error(message))).toBe(said);
  });
});

describe("oath show and list", () => {
  it("shows the oath and what is left", async () => {
    const opened = await open();
    const result = await oath(["show", opened.oath]);
    expect(result.out).toContain("Status:    Active");
    expect(result.out).toContain("$5.00 a payment, $20.00 in all");
    expect(result.out).toContain("$0.00, $20.00 left");
    expect(result.out).toContain("holds $20.00, approved for $20.00");
    const list = await oath(["list"]);
    expect(list.out).toContain(opened.oath);
    expect(list.out).toContain("$0.00 of $20.00");
  });

  it("never calls an oath active once its end date has passed", async () => {
    const opened = await open();
    sandbox.advance(8 * DAY);
    const shown = await oath(["show", opened.oath]);
    expect(shown.out).toContain("Status:    Expired (ended");
    expect(shown.out).not.toContain("Active");
    const list = await oath(["list"]);
    expect(list.out).toContain("Expired");
    expect(list.out).not.toContain("Active");
    expect(await json<{ status: string }>(["show", opened.oath])).toMatchObject(
      { status: "Expired" },
    );
  });

  it("says so when there are no oaths", async () => {
    expect((await oath(["list"])).out).toMatch(/has no oaths/);
  });
});

describe("oath add and raise", () => {
  it("adds money to the purse and approves it", async () => {
    const opened = await open();
    const added = await json<{ balance: string; approved: string }>([
      "add",
      opened.oath,
      "7.50",
    ]);
    expect(added).toMatchObject({ balance: "27500000", approved: "27500000" });
    expect(await dollars(opened.mint, user.publicKey)).toBe(usdc(172.5));
  });

  it("refuses to add more than the wallet holds", async () => {
    const opened = await open();
    const result = await oath(["add", opened.oath, "500"]);
    expect(result).toMatchObject({
      code: 1,
      err: "Your wallet holds $180.00 of this money, less than the $500.00 to add.",
    });
  });

  it("raises the limits and the end date", async () => {
    const opened = await open();
    const raised = await oath([
      "raise",
      opened.oath,
      "--budget",
      "30",
      "--each",
      "8",
      "--days",
      "14",
      "--pay",
      thief.toBase58(),
    ]);
    expect(raised.code, raised.err).toBe(0);
    const view = await onChain(opened.oath);
    expect(view).toMatchObject({ spendCap: usdc(30), perTxCap: usdc(8) });
    expect(view.expiry - sandbox.now).toBe(14 * DAY);
    expect(view.allowedRecipients).toHaveLength(2);
    expect(raised.out).toContain("oath add");
  });

  it("needs the agent's key to move the end date, and only for that", async () => {
    const opened = await open("--agent-key", join(home, "elsewhere.json"));
    const later = ["raise", opened.oath, "--days", "14"];
    const without = await oath(later);
    expect(without.err).toBe(
      `The key of the agent ${opened.agent} is not in ${join(home, ".config", "oath")}. Say where it is with --agent-key <file>.`,
    );
    const wrong = saveKey("wrong.json", Keypair.generate());
    expect((await oath([...later, "--agent-key", wrong])).err).toContain(
      `The agent of this oath is ${opened.agent}, but`,
    );
    const right = await oath([...later, "--agent-key", opened.agentKeyFile]);
    expect(right.code, right.err).toBe(0);
    const budget = await oath(["raise", opened.oath, "--budget", "40"]);
    expect(budget.code, budget.err).toBe(0);
  });

  it.each([
    [["--budget", "10"], /not more than the current \$20\.00/],
    [["--budget", "20"], /not more than the current \$20\.00/],
    [["--each", "5"], /not more than the current \$5\.00/],
    [["--days", "3"], /would end the oath before/],
    [[], /Say what to raise/],
  ])("only raises: %j", async (flags, message) => {
    const opened = await open();
    const result = await oath(["raise", opened.oath, ...flags]);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(message);
  });

  it("will not touch an oath that belongs to someone else", async () => {
    const opened = await open();
    userFile = saveKey("other.json", sandbox.wallet(5));
    const result = await oath(["raise", opened.oath, "--budget", "40"]);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/belongs to/);
  });
});

describe("a sub-oath belongs to its parent, not to the person who owns the money", () => {
  it("cannot be added to, raised or ended with the CLI", async () => {
    const opened = await open("--allow-helpers");
    const agent = agentOf(opened);
    sandbox.svm.airdrop(agent.publicKey, 1_000_000_000n);
    const helper = sandbox.wallet(1);
    const { ix, oath: child } = await sandbox.client.buildDelegateOathIx({
      delegator: agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: new PublicKey(opened.oath),
      terms: oathTerms({
        purpose: "sub",
        recipients: [shop],
        spendCap: usdc(8),
        perTxCap: usdc(2),
        stakeLamports: 10_000_000n,
        hours: 1,
      }),
    });
    await sandbox.client.send([ix], [agent, helper]);
    for (const args of [
      ["add", child.toBase58(), "1"],
      ["raise", child.toBase58(), "--budget", "40"],
      ["end", child.toBase58()],
    ]) {
      const result = await oath(args);
      expect(result.code).toBe(1);
      expect(result.err).toMatch(/is a sub-oath|belongs to/);
    }
    expect((await onChain(child.toBase58())).status).toBe("Active");
  });
});

describe("a sub-oath given out by a person who is an agent themselves", () => {
  // Their key is the sub-oath's user, so only the sub-oath check stands in the way.
  it("is still not something add, raise or end may touch", async () => {
    const terms = oathTerms({
      purpose: "own",
      recipients: [shop],
      spendCap: usdc(20),
      perTxCap: usdc(5),
      stakeLamports: 10_000_000n,
      hours: 24,
      actionTypes: ["Payment", "Delegate"],
    });
    const employer = sandbox.wallet(1);
    const { ix, oath: root } = await sandbox.client.buildCreateOathIx({
      user: employer.publicKey,
      agent: user.publicKey,
      terms,
    });
    await sandbox.client.send([ix], [employer, user]);
    const helper = sandbox.wallet(1);
    const sub = await sandbox.client.buildDelegateOathIx({
      delegator: user.publicKey,
      subAgent: helper.publicKey,
      parentOath: root,
      terms: { ...terms, spendCap: usdc(8), perTxCap: usdc(2) },
    });
    await sandbox.client.send([sub.ix], [user, helper]);
    for (const args of [
      ["add", sub.oath.toBase58(), "1"],
      ["raise", sub.oath.toBase58(), "--budget", "40"],
      ["end", sub.oath.toBase58()],
    ]) {
      const result = await oath(args);
      expect(result.err, args[0]).toMatch(/is a sub-oath/);
    }
    expect((await onChain(sub.oath.toBase58())).status).toBe("Active");
  });
});

describe("oath end", () => {
  it("ends the oath and takes all the money back in one transaction", async () => {
    const opened = await open();
    const agent = agentOf(opened);
    await oath([
      "pay",
      opened.oath,
      shop.toBase58(),
      "2",
      "--agent-key",
      opened.agentKeyFile,
    ]);
    const before = await sandbox.connection.getBalance(user.publicKey);

    const ended = await json<{
      ended: boolean;
      returned: string;
      transaction: string;
    }>(["end", opened.oath]);
    expect(ended).toMatchObject({ ended: true, returned: "18000000" });
    // $180 of test dollars were left over when the oath was opened.
    expect(await dollars(opened.mint, user.publicKey)).toBe(usdc(198));
    expect(
      await sandbox.client.fetchPurse(
        user.publicKey,
        new PublicKey(opened.oath),
      ),
    ).toBeNull();
    expect((await onChain(opened.oath)).status).toBe("Revoked");
    // Closing the purse gives its rent back, so the wallet gains SOL, less fees.
    expect(await sandbox.connection.getBalance(user.publicKey)).toBeGreaterThan(
      before,
    );

    const check = await oath(["check", opened.oath, shop.toBase58(), "1"]);
    expect(check.out).toMatch(/^Not allowed: The oath is revoked/);
    expect(agent.publicKey.toBase58()).toBe(opened.agent);
  });

  it("still takes the money back when ending the oath fails", async () => {
    const opened = await open();
    beforeSending((tx) => {
      if (tx.instructions.some((i) => i.programId.equals(DEFAULT_PROGRAM_ID)))
        throw new Error("the Oath program cannot be reached");
    });

    const result = await oath(["end", opened.oath]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("Ending the oath did not go through");
    expect(result.err).toContain("Took back $20.00");
    expect(await dollars(opened.mint, user.publicKey)).toBe(usdc(200));
    expect(
      await sandbox.client.fetchPurse(
        user.publicKey,
        new PublicKey(opened.oath),
      ),
    ).toBeNull();
  });

  /** What the chain looks like after a stranger sends the purse a coin. */
  const sendCoin = (purse: PublicKey) => {
    const account = sandbox.svm.getAccount(purse)!;
    const data = Buffer.from(account.data);
    data.writeBigUInt64LE(data.readBigUInt64LE(64) + 1n, 64);
    sandbox.svm.setAccount(purse, { ...account, data });
  };

  it("still ends the oath and empties the purse when a coin arrives at that moment", async () => {
    const opened = await open();
    const purse = new PublicKey(opened.purse);
    const restore = beforeSending(() => {
      restore();
      sendCoin(purse);
    });
    const result = await oath(["end", opened.oath]);
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain("and closed the purse");
    expect((await onChain(opened.oath)).status).toBe("Revoked");
    expect(await dollars(opened.mint, user.publicKey)).toBe(usdc(200) + 1n);
    expect(sandbox.svm.getAccount(purse)).toBeNull();
  });

  it("gets the money out even when the coins never stop", async () => {
    const opened = await open();
    const purse = new PublicKey(opened.purse);
    const calm = beforeSending(() => sendCoin(purse));
    const result = await oath(["end", opened.oath]);
    calm();
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain(
      "Closing the purse did not go through. Someone sent money to the purse at the same moment",
    );
    expect((await onChain(opened.oath)).status).toBe("Revoked");
    expect(await dollars(opened.mint, user.publicKey)).toBeGreaterThanOrEqual(
      usdc(200),
    );
    const again = await oath(["end", opened.oath]);
    expect(again.out).toContain("and closed the purse");
  });

  it("says so, and exits with 1, when the money would not come out", async () => {
    const opened = await open();
    beforeSending((tx) => {
      if (tx.instructions.some((i) => i.programId.equals(TOKEN_PROGRAM_ID)))
        throw new Error("the token program cannot be reached");
    });
    const result = await oath(["end", opened.oath]);
    expect(result.code).toBe(1);
    expect(result.err).toContain(`Ended oath ${opened.oath}.`);
    expect(result.err).toContain("The money is still in the purse.");
  });

  it("takes the money back from an oath that already ended", async () => {
    const opened = await open();
    sandbox.advance(8 * DAY);
    const result = await oath(["end", opened.oath]);
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain("Took back $20.00");
  });
});

describe("oath pay and check, as the agent", () => {
  it("pays a listed recipient and says no, with the reason, to anything else", async () => {
    const opened = await open();
    const as = ["--agent-key", opened.agentKeyFile];
    const paid = await oath([
      "pay",
      opened.oath,
      shop.toBase58(),
      "2.25",
      ...as,
    ]);
    expect(paid.code, paid.err).toBe(0);
    expect(paid.out).toContain("Paid $2.25");
    expect(await dollars(opened.mint, shop)).toBe(usdc(2.25));

    expect((await oath(["check", opened.oath, shop.toBase58(), "6"])).out).toBe(
      "Not allowed: $6.00 is more than $5.00 per payment.",
    );
    const refused = await oath([
      "pay",
      opened.oath,
      shop.toBase58(),
      "6",
      ...as,
    ]);
    expect(refused).toMatchObject({
      code: 1,
      err: "The oath refused this: $6.00 is more than $5.00 per payment.",
    });
    const stranger = await oath([
      "pay",
      opened.oath,
      thief.toBase58(),
      "1",
      ...as,
    ]);
    expect(stranger.err).toMatch(/not one of the recipients/);
    expect(await dollars(opened.mint, shop)).toBe(usdc(2.25));
  });

  it("exits with 1 when a payment would not be allowed, so scripts can branch on it", async () => {
    const opened = await open();
    const no = await oath(["check", opened.oath, shop.toBase58(), "6"]);
    expect(no.code).toBe(1);
    expect(no.out).toMatch(/^Not allowed/);
    const yes = await oath(["check", opened.oath, shop.toBase58(), "1"]);
    expect(yes.code).toBe(0);
  });

  it("says OATH_WEBSITES is needed when the oath limits websites", async () => {
    const opened = await open("--website", "shop.com", "--website", "b.org");
    const args = ["check", opened.oath, shop.toBase58(), "1", "--website"];
    const without = await oath([...args, "shop.com"]);
    expect(without.out).toContain("set OATH_WEBSITES");
    const withList = await oath([...args, "shop.com"], {
      env: { OATH_WEBSITES: "shop.com,b.org" },
    });
    expect(withList.out).toMatch(/^Allowed/);
    const wrong = await oath([...args, "evil.com"], {
      env: { OATH_WEBSITES: "shop.com,b.org" },
    });
    expect(wrong.out).toMatch(/evil\.com is not one of the websites/);
    expect(wrong.out).not.toContain("set OATH_WEBSITES");
  });

  it("finds the agent's key where oath new put it, or where it is told to look", async () => {
    const pay = (opened: Opened) => ["pay", opened.oath, shop.toBase58(), "1"];
    await open();
    const found = await oath(pay(await open()));
    expect(found.code, found.err).toBe(0);

    const elsewhere = await open("--agent-key", join(home, "elsewhere.json"));
    const lost = await oath(pay(elsewhere));
    expect(lost.err).toContain("Say where it is with --agent-key <file>.");
    const viaEnv = await oath(pay(elsewhere), {
      env: { OATH_AGENT_KEY: elsewhere.agentKeyFile },
    });
    expect(viaEnv.code, viaEnv.err).toBe(0);
  });
});

describe("oath keep", () => {
  it("returns the stake of an oath that ended, once the judge's window has passed", async () => {
    const opened = await open();
    const lamports = () =>
      sandbox.connection.getBalance(new PublicKey(opened.agent));

    sandbox.advance(7 * DAY + 3600);
    expect((await oath(["keep"])).out).toMatch(/^Nothing to do/);

    sandbox.advance(DAY);
    const before = await lamports();
    const kept = await oath(["keep"]);
    expect(kept.out).toMatch(new RegExp(`^return stake: ${opened.oath} done`));
    expect((await onChain(opened.oath)).status).toBe("Expired");
    expect(await lamports()).toBe(before + 10_000_000);
    expect((await oath(["keep"])).out).toMatch(/^Nothing to do/);
  });

  it("hands back what a finished sub-oath never spent, while that is still of use", async () => {
    const opened = await open("--allow-helpers");
    const agent = agentOf(opened);
    // Hiring a helper costs the agent the helper's account rent, which the fee reserve does not cover.
    sandbox.svm.airdrop(agent.publicKey, 1_000_000_000n);
    const helper = sandbox.wallet(1);
    const { ix, oath: child } = await sandbox.client.buildDelegateOathIx({
      delegator: agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: new PublicKey(opened.oath),
      terms: oathTerms({
        purpose: "sub",
        recipients: [shop],
        spendCap: usdc(8),
        perTxCap: usdc(2),
        stakeLamports: 10_000_000n,
        hours: 1,
      }),
    });
    await sandbox.client.send([ix], [agent, helper]);
    expect((await onChain(opened.oath)).spent).toBe(usdc(8));
    expect((await oath(["keep"])).out).toMatch(/^Nothing to do/);

    expect((await oath(["show", opened.oath])).out).toContain("Sub-oaths: 1");

    sandbox.advance(2 * 3600);
    const kept = await oath(["keep"]);
    expect(kept.out).toMatch(
      new RegExp(`^settle sub-oath: ${child.toBase58()} done`),
    );
    expect((await onChain(opened.oath)).spent).toBe(0n);
    expect((await oath(["keep"])).out).toMatch(/^Nothing to do/);
  });

  it("leaves the sub-oaths of an oath that has ended alone, since they have stopped too", async () => {
    const opened = await open("--allow-helpers");
    const agent = agentOf(opened);
    sandbox.svm.airdrop(agent.publicKey, 1_000_000_000n);
    const helper = sandbox.wallet(1);
    const { ix, oath: child } = await sandbox.client.buildDelegateOathIx({
      delegator: agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: new PublicKey(opened.oath),
      terms: oathTerms({
        purpose: "sub",
        recipients: [shop],
        spendCap: usdc(8),
        perTxCap: usdc(2),
        stakeLamports: 10_000_000n,
        hours: 1,
      }),
    });
    await sandbox.client.send([ix], [agent, helper]);
    await oath(["end", opened.oath]);
    expect((await oath(["show", child.toBase58()])).out).toContain(
      "Status:    Stopped (an oath above it has ended)",
    );
    expect((await oath(["keep"])).out).toMatch(/^Nothing to do/);
  });

  it("works from the bottom up, so one round brings a helper's helper's money all the way back", () => {
    const at = (n: number) => new PublicKey(new Uint8Array(32).fill(n));
    const make = (n: number, over: Partial<OathAccountView>) =>
      ({
        oathPda: at(n),
        parent: n > 1 ? at(n - 1) : null,
        depth: n - 1,
        status: "Active",
        expiry: 1000,
        spendCap: 10n,
        spent: 0n,
        returned: 0n,
        ...over,
      }) as OathAccountView;
    const plan = (...oaths: OathAccountView[]) =>
      planChores(oaths, 500).map((c) => [c.action, c.oath]);
    const settle = (n: number) => ["settle sub-oath", at(n).toBase58()];

    const root = make(1, { spent: 10n });
    // The helper gave all of its 10 away, so by itself it has nothing to hand back yet.
    const helper = make(2, { status: "Revoked", spent: 10n });
    const last = make(3, {});
    expect(plan(root, helper, last)).toEqual([settle(3), settle(2)]);
    expect(plan(root, helper, make(3, { spent: 4n, returned: 6n }))).toEqual(
      [],
    );
    expect(plan(make(1, { status: "Revoked" }), helper, last)).toEqual([]);
    expect(plan(helper, last)).toEqual([]);
  });

  it("keeps watching until it is told to stop", async () => {
    const opened = await open();
    sandbox.advance(9 * DAY);
    const stop = new AbortController();
    const lines: string[] = [];
    const result = await oath(["keep", "--watch", "--every", "1"], {
      signal: stop.signal,
      out: (t) => {
        lines.push(t);
        stop.abort();
      },
    });
    expect(result.code).toBe(0);
    expect(lines[0]).toContain(`return stake: ${opened.oath} done`);
  });

  it("has no --once, because one round is what it does without --watch", async () => {
    const result = await oath(["keep", "--once"]);
    expect(result.err).toMatch(/Unknown option --once/);
  });

  it("goes on after a round fails, for instance when the connection drops", async () => {
    await open();
    const stop = new AbortController();
    const real = sandbox.connection.getProgramAccounts.bind(sandbox.connection);
    let calls = 0;
    sandbox.connection.getProgramAccounts = (async (...args: never[]) => {
      // Each round asks twice. The first round's first ask fails.
      if (++calls === 1) throw new Error("fetch failed");
      if (calls > 2) stop.abort();
      return (real as (...a: never[]) => unknown)(...args);
    }) as typeof sandbox.connection.getProgramAccounts;
    const result = await oath(["keep", "--watch", "--every", "0.01"], {
      signal: stop.signal,
    });
    expect(result).toMatchObject({ code: 0, out: "Stopped watching." });
    expect(result.err).toContain("This round failed, trying again");
    expect(calls).toBeGreaterThan(2);
  });
});
