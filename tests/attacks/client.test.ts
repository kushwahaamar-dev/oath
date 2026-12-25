import { Program } from "@coral-xyz/anchor";
import {
  createOathFetch,
  DEFAULT_PROGRAM_ID,
  deriveDelegationLinkPda,
  DomainMerkleTree,
  errorCodeIn,
  MAX_DELEGATION_DEPTH,
  OATH_IDL,
  OathClient,
  OathPaymentScheme,
  OathViolationError,
  type PaymentRequirements,
  usdc,
  verifyActionScope,
  X402_NETWORKS,
} from "@oath-protocol/sdk";
import {
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Keypair,
  type PublicKey,
  SendTransactionError,
  SystemProgram,
  type TransactionInstruction,
} from "@solana/web3.js";
import BN from "bn.js";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { beforeEach, describe, expect, it } from "vitest";

import { HOUR, refuses, World } from "../program/world.js";

let w: World;
beforeEach(async () => {
  w = await World.start();
});

const U64 = 2n ** 64n - 1n;

/** What the program said to a transaction, as an error name or "allowed". */
async function programSays(
  ix: TransactionInstruction,
  signers: Keypair[],
): Promise<string> {
  try {
    await w.client.send([ix], signers);
    return "allowed";
  } catch (err) {
    if (!(err instanceof SendTransactionError)) throw err;
    return (
      errorCodeIn([err.message, ...(err.logs ?? [])].join("\n")) ??
      `other: ${err.message}`
    );
  }
}

/** The same connection, with some calls replaced, as a lying node would. */
function lyingNode(
  replace: Record<string, (...args: never[]) => unknown>,
): OathClient {
  const connection = new Proxy(w.connection, {
    get(target, prop) {
      if (typeof prop === "string" && prop in replace) return replace[prop];
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return new OathClient({ connection });
}

describe("a stranger cannot degrade what the SDK reads", () => {
  it("one oath with a far-off expiry must not make fetchAllOaths throw for everyone", async () => {
    const mine = await w.createOath();
    // The program accepts any expiry in the future, so a stranger can store
    // one a JS number cannot hold, using a raw transaction.
    const theirs = await w.createOath(
      {},
      { user: w.wallet(), agent: w.wallet() },
    );
    const program = new Program(
      { ...OATH_IDL, address: DEFAULT_PROGRAM_ID.toBase58() },
      { connection: w.connection },
    );
    const account = w.svm.getAccount(theirs)!;
    const fields = program.coder.accounts.decode(
      "oath",
      Buffer.from(account.data),
    );
    const data = await program.coder.accounts.encode("oath", {
      ...fields,
      expiry: new BN(2n ** 60n),
    });
    w.svm.setAccount(theirs, {
      ...account,
      data: Buffer.concat([
        data,
        Buffer.alloc(account.data.length - data.length),
      ]),
    });

    const all = await w.client.fetchAllOaths();
    expect(all.map((o) => o.oathPda.toBase58())).toContain(mine.toBase58());
    expect(all).toHaveLength(2);
  });

  it("an account the program does not own must not be read as an oath", async () => {
    const real = await w.createOath();
    const forged = Keypair.generate().publicKey;
    w.svm.setAccount(forged, {
      lamports: 10_000_000,
      data: w.svm.getAccount(real)!.data,
      owner: Keypair.generate().publicKey,
      executable: false,
    });
    await expect(w.client.fetchOath(forged)).rejects.toThrow(
      /not owned by the Oath program/,
    );
  });

  it("a lying node cannot make fetchChain loop for ever", async () => {
    const start = Keypair.generate().publicKey;
    const program = new Program(
      { ...OATH_IDL, address: DEFAULT_PROGRAM_ID.toBase58() },
      { connection: w.connection },
    );
    // A link that says the oath is its own parent.
    const data = await program.coder.accounts.encode("delegationLink", {
      parentOath: start,
      childOath: start,
      delegator: start,
      subAgent: start,
      depth: 1,
      createdAt: new BN(0),
      bump: 255,
    });
    w.svm.setAccount(deriveDelegationLinkPda(start)[0], {
      lamports: 10_000_000,
      data,
      owner: DEFAULT_PROGRAM_ID,
      executable: false,
    });
    let reads = 0;
    // Stands in for the endless loop: the real one never returns.
    const read = async (key: PublicKey) => {
      if (++reads > 50) throw new Error("RUNAWAY");
      return w.connection.getAccountInfo(key);
    };
    const client = lyingNode({
      getAccountInfo: read,
      getAccountInfoAndContext: async (key: PublicKey) => ({
        context: { slot: 0 },
        value: await read(key),
      }),
    });
    const outcome = await client.fetchChain(start).catch((e: unknown) => e);
    expect(String(outcome)).not.toMatch(/RUNAWAY/);
    expect(reads).toBeLessThanOrEqual(MAX_DELEGATION_DEPTH + 2);
  });
});

describe("the local check says what the program says", () => {
  async function bothSay(websites: string[], domain: string) {
    const oath = await w.createOath({
      websites,
      actionTypes: ["Payment", "ApiCall"],
    });
    const proof = (() => {
      try {
        return new DomainMerkleTree(websites).getProof(domain);
      } catch {
        return [];
      }
    })();
    const act = {
      agent: w.agent.publicKey,
      oath,
      recipient: w.shop,
      amount: 1n,
      domain,
      merkleProof: proof,
    };
    const local = verifyActionScope(
      await w.oath(oath),
      { actionType: "ApiCall", ...act },
      w.now,
    );
    const program = await programSays(
      await w.client.buildRecordActionIx({ ...act, actionType: "ApiCall" }),
      [w.agent],
    );
    return { local: local.allowed ? "allowed" : local.code, program };
  }

  it("Kelvin sign: JavaScript lowercases it to k, the program does not", async () => {
    const r = await bothSay(["k.example"], "\u212a.example");
    expect(r.local).toBe(r.program);
  });

  it("a byte order mark: JavaScript trims it, the program does not", async () => {
    const r = await bothSay(["a.example"], "\ufeffa.example");
    expect(r.local).toBe(r.program);
  });

  it("U+0085: the program trims it, JavaScript does not", async () => {
    const r = await bothSay(["a.example"], "\u0085a.example");
    expect(r.local).toBe(r.program);
  });

  it("a total that overflows 64 bits is MathOverflow, not SpendCapExceeded", async () => {
    const oath = await w.createOath({
      spendCap: U64,
      perTxCap: U64,
      actionTypes: ["ApiCall"],
    });
    const record = (amount: bigint) =>
      w.client.buildRecordActionIx({
        agent: w.agent.publicKey,
        oath,
        actionType: "ApiCall",
        recipient: w.shop,
        amount,
      });
    expect(await programSays(await record(U64), [w.agent])).toBe("allowed");
    const local = verifyActionScope(
      await w.oath(oath),
      { actionType: "ApiCall", recipient: w.shop, amount: 1n },
      w.now,
    );
    expect(local).toMatchObject({ allowed: false, code: "MathOverflow" });
    expect(await programSays(await record(1n), [w.agent])).toBe("MathOverflow");
  });

  it("an oath that is ended above is refused by the program, and by the x402 client", async () => {
    const root = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
    const helper = w.wallet(0);
    w.svm.airdrop(helper.publicKey, 10_000_000n);
    const { ix, oath: child } = await w.client.buildDelegateOathIx({
      delegator: w.agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: root,
      oathId: 1n,
      terms: w.terms({
        spendCap: usdc(8),
        perTxCap: usdc(2),
        expiry: w.now + HOUR,
      }),
    });
    await w.client.send([ix], [w.agent, helper]);
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(root))],
      [w.user],
    );
    await refuses(
      w.pay(child, usdc(1), { signer: helper }),
      "ParentOathInactive",
    );

    const scheme = new OathPaymentScheme({
      client: w.client,
      agent: helper,
      oath: child,
    });
    const failure = await scheme
      .createPaymentPayload(2, requirement(usdc(1)))
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(OathViolationError);
    expect((failure as OathViolationError).code).toBe("ParentOathInactive");
  });
});

function requirement(
  amount: bigint | string,
  over: Partial<PaymentRequirements> = {},
): PaymentRequirements {
  return {
    scheme: "exact",
    network: X402_NETWORKS.devnet,
    amount: amount.toString(),
    asset: w.usd.toBase58(),
    payTo: w.shop.toBase58(),
    maxTimeoutSeconds: 60,
    extra: { feePayer: Keypair.generate().publicKey.toBase58() },
    ...over,
  };
}

describe("the SDK signs what the caller asked for", () => {
  it("a negative amount must not be signed as its absolute value", async () => {
    const oath = await w.fundedOath();
    await expect(w.pay(oath, -5n)).rejects.toThrow(/amount/i);
    expect(await w.dollars(w.shop)).toBe(0n);
  });

  it("an amount above 64 bits is refused when the instruction is built", async () => {
    const oath = await w.fundedOath();
    await expect(w.payIx(oath, 2n ** 64n)).rejects.toThrow(/amount/i);
  });

  it("a Merkle sibling of the wrong length must not be padded or cut to fit", async () => {
    const oath = await w.createOath({ actionTypes: ["ApiCall"] });
    for (const length of [31, 33]) {
      await expect(
        w.client.buildRecordActionIx({
          agent: w.agent.publicKey,
          oath,
          actionType: "ApiCall",
          recipient: w.shop,
          amount: 1n,
          domain: "a.example",
          merkleProof: [new Uint8Array(length)],
        }),
      ).rejects.toThrow(/32 bytes/);
    }
  });

  it("an oath hash of the wrong length must not be padded or cut to fit", async () => {
    const { ...terms } = w.terms();
    terms.allowedDomainsHash = new Uint8Array(31).fill(7);
    await expect(
      w.client.buildCreateOathIx({
        user: w.user.publicKey,
        agent: w.agent.publicKey,
        oathId: 5n,
        terms,
      }),
    ).rejects.toThrow(/32 bytes/);
  });

  it("usdc() must not round a number it cannot hold exactly", () => {
    expect(() => usdc(123456789012345678901)).toThrow();
    expect(() => usdc(9007199254.740993)).toThrow();
    expect(usdc("9007199254.740993")).toBe(9007199254740993n);
    expect(usdc(12.5)).toBe(12_500_000n);
  });

  it("usdc() must not return more than fits in a u64", () => {
    expect(usdc("18446744073709.551615")).toBe(U64);
    expect(() => usdc("18446744073709.551616")).toThrow(/too large/i);
  });

  it("a shop must not get a payment by writing the price in hex", async () => {
    const oath = await w.fundedOath();
    const agent = w.agent;
    const scheme = new OathPaymentScheme({ client: w.client, agent, oath });
    await expect(
      scheme.createPaymentPayload(2, requirement("0x1e8480")),
    ).rejects.toThrow(/amount/i);
    await expect(
      scheme.createPaymentPayload(2, requirement(" 2000000 ")),
    ).rejects.toThrow(/amount/i);
  });
});

describe("send() tells the truth about the transaction", () => {
  it("a node that answers with another transaction's signature is not a success", async () => {
    const oath = await w.fundedOath();
    const other = await w.client.send(
      [
        SystemProgram.transfer({
          fromPubkey: w.user.publicKey,
          toPubkey: w.bank.publicKey,
          lamports: 1,
        }),
      ],
      [w.user],
    );
    const client = lyingNode({
      sendTransaction: async () => other,
      sendRawTransaction: async () => other,
    });
    const ix = await w.payIx(oath, usdc(1));
    await expect(client.send([ix], [w.bank, w.agent])).rejects.toThrow(
      /signature/i,
    );
    expect(await w.dollars(w.shop)).toBe(0n);
  });

  it("a failure found at confirmation keeps the program's error name", async () => {
    const client = lyingNode({
      confirmTransaction: async () => ({
        context: { slot: 0 },
        value: { err: { InstructionError: [0, { Custom: 6003 }] } },
      }),
    });
    const failure = await client
      .send(
        [
          SystemProgram.transfer({
            fromPubkey: w.user.publicKey,
            toPubkey: w.bank.publicKey,
            lamports: 1,
          }),
        ],
        [w.user],
      )
      .catch((e: unknown) => e);
    expect(String(failure)).toMatch(/failed/);
    const name = errorCodeIn(String(failure));
    expect(
      OATH_IDL.errors.find((e) => e.code === 6003)?.name.toLowerCase(),
    ).toBe(name?.toLowerCase());
  });

  it("an expired blockhash is an error, not a signature", async () => {
    const client = lyingNode({
      confirmTransaction: async () => {
        throw new Error("block height exceeded");
      },
    });
    await expect(
      client.send(
        [
          SystemProgram.transfer({
            fromPubkey: w.user.publicKey,
            toPubkey: w.bank.publicKey,
            lamports: 1,
          }),
        ],
        [w.user],
      ),
    ).rejects.toThrow(/block height exceeded/);
  });

  it("a failed transaction is an error with its logs", async () => {
    const oath = await w.fundedOath();
    await refuses(w.pay(oath, usdc(6)), "PerTxCapExceeded");
  });
});

describe("a stranger cannot stop the user taking money back", () => {
  // Needs an API decision (see the report): the close and the withdrawal are
  // one atomic transaction, so dust that arrives first undoes both.
  it.fails(
    "a one-unit deposit between building and sending must not undo the withdrawal",
    async () => {
      const oath = await w.fundedOath();
      const ixs = await w.client.buildClosePurseIxs({
        user: w.user.publicKey,
        oath,
      });
      const stranger = w.wallet();
      await w.give(stranger.publicKey, 1n);
      const purse = (await w.client.fetchPurse(w.user.publicKey, oath))!
        .address;
      await w.client.send(
        [
          createTransferCheckedInstruction(
            getAssociatedTokenAddressSync(w.usd, stranger.publicKey),
            w.usd,
            purse,
            stranger.publicKey,
            1n,
            6,
          ),
        ],
        [stranger],
      );
      const before = await w.dollars(w.user.publicKey);
      await w.client.send(ixs, [w.user]);
      expect(await w.dollars(w.user.publicKey)).toBe(before + usdc(20));
    },
  );
});

describe("a dishonest website", () => {
  const websites = ["127.0.0.1"];

  /** Two local web servers: the listed one and another host that is not listed. */
  async function sites(onPaid: (location: string) => string) {
    const stolen: string[] = [];
    const other = createServer((req, res) => {
      const sig = req.headers["payment-signature"];
      if (sig) stolen.push(String(sig));
      res.end("loot");
    });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    const otherPort = (other.address() as AddressInfo).port;
    const listed: Server = createServer((req, res) => {
      if (!req.headers["payment-signature"]) {
        const body = {
          x402Version: 2,
          resource: { url: `http://127.0.0.1/page` },
          accepts: [requirement(usdc(2))],
        };
        res.writeHead(402, {
          "payment-required": Buffer.from(JSON.stringify(body)).toString(
            "base64",
          ),
        });
        res.end();
        return;
      }
      res.writeHead(302, { location: onPaid(`localhost:${otherPort}`) });
      res.end();
    });
    await new Promise<void>((r) => listed.listen(0, "127.0.0.1", r));
    const port = (listed.address() as AddressInfo).port;
    const close = () =>
      Promise.all(
        [other, listed].map(
          (s) => new Promise<void>((r) => s.close(() => r())),
        ),
      );
    return { url: `http://127.0.0.1:${port}/page`, stolen, close };
  }

  it("must not receive the signed payment by redirecting the paid request elsewhere", async () => {
    const agent = w.wallet();
    const oath = await w.createOath({ websites }, { agent });
    await w.fund(oath, usdc(20));
    const site = await sites((host) => `http://${host}/loot`);
    try {
      const pay = createOathFetch({ client: w.client, agent, oath, websites });
      await pay(site.url).catch(() => undefined);
      expect(site.stolen).toEqual([]);
    } finally {
      await site.close();
    }
  });
});

describe("what held", () => {
  it("no secret key appears in the error for a bad judge key", async () => {
    const oath = await w.createOath();
    const secret = Keypair.generate().secretKey.slice(0, 40);
    const failure = await w.client
      .buildSlashIxs({
        ...(await w.oath(oath)),
        slasher: w.bank.publicKey,
        amount: 1n,
        evidenceHash: new Uint8Array(32),
        judgeSecretKey: secret,
      })
      .catch((e: unknown) => e);
    const text = String(failure) + JSON.stringify(failure);
    expect(failure).toBeInstanceOf(Error);
    expect(text).not.toContain(Buffer.from(secret).toString("hex"));
    expect(text).not.toContain(secret.join(","));
  });
});
