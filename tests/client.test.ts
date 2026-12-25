import { Program } from "@coral-xyz/anchor";
import {
  buildSlashSignatureIx,
  DEFAULT_PROGRAM_ID,
  errorCodeIn,
  MAX_DELEGATION_DEPTH,
  OATH_IDL,
  OathClient,
  OathPaymentScheme,
  type PaymentRequirements,
  usdc,
  X402_NETWORKS,
} from "@oath-protocol/sdk";
import { mintTo } from "@solana/spl-token";
import { Keypair, SystemProgram } from "@solana/web3.js";
import BN from "bn.js";
import { beforeEach, describe, expect, it } from "vitest";

import { HOUR, refuses, World } from "./program/world.js";

let w: World;
beforeEach(async () => {
  w = await World.start();
});

const U64 = 2n ** 64n - 1n;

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
    // Older versions of the program took any expiry, also one that a JavaScript
    // number cannot hold.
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
    const oath = await w.oath(await w.createOath());
    const parent = oath.oathPda;
    const client = Object.create(w.client) as OathClient;
    let reads = 0;
    client.fetchOath = async () => {
      reads++;
      return { ...oath, parent };
    };
    await expect(client.fetchChain({ parent })).rejects.toThrow(/deeper/);
    expect(reads).toBe(MAX_DELEGATION_DEPTH);
  });
});

describe("a sub-agent whose user has ended the oath above", () => {
  it("is told so before anything is signed", async () => {
    const root = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
    const helper = w.wallet();
    const { ix, oath } = await w.client.buildDelegateOathIx({
      delegator: w.agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: root,
      oathId: w.newId(),
      terms: w.terms({ spendCap: usdc(8), perTxCap: usdc(2) }),
    });
    await w.client.send([ix], [w.agent, helper]);
    const intent = {
      actionType: "Payment" as const,
      recipient: w.shop,
      amount: usdc(1),
    };
    const say = async () => (await w.client.verifyOnChain(oath, intent)).check;
    const scheme = new OathPaymentScheme({
      client: w.client,
      agent: helper,
      oath,
    });
    expect(await say()).toMatchObject({ allowed: true });
    await scheme.createPaymentPayload(2, requirement(usdc(1)));

    const end = await w.client.buildRevokeOathIx(await w.oath(root));
    await w.client.send([end], [w.user]);
    const code = "ParentOathInactive";
    expect(await say()).toMatchObject({ allowed: false, code });
    await expect(
      scheme.createPaymentPayload(2, requirement(usdc(1))),
    ).rejects.toMatchObject({ name: "OathViolationError", code });

    // Not even when the oath above is gone from the chain.
    w.advance(HOUR + 1);
    const close = await w.client.buildCloseOathIx({
      oathPda: root,
      user: w.user.publicKey,
    });
    await w.client.send([close], [w.user]);
    expect(await say()).toMatchObject({ allowed: false, code });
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
      getSignatureStatuses: async () => ({
        context: { slot: 0 },
        value: [
          {
            slot: 0,
            confirmations: 1,
            confirmationStatus: "confirmed",
            err: { InstructionError: [0, { Custom: 6003 }] },
          },
        ],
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
      getSignatureStatuses: async () => ({
        context: { slot: 0 },
        value: [null],
      }),
      getBlockHeight: async () => Number.MAX_SAFE_INTEGER,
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
    ).rejects.toThrow(/safe to try again/);
  }, 10_000);

  it("a failed transaction is an error with its logs", async () => {
    const oath = await w.fundedOath();
    await refuses(w.pay(oath, usdc(6)), "PerTxCapExceeded");
  });
});

describe("a coin that lands in the purse just before the user empties it", () => {
  it("can stop the purse from closing, but not the money from coming back", async () => {
    const oath = await w.fundedOath();
    const parties = { user: w.user.publicKey, oath };
    const close = await w.client.buildClosePurseIxs(parties);
    const withdraw = await w.client.buildWithdrawIxs(parties);
    const purse = await w.client.fetchPurse(w.user.publicKey, oath);
    await mintTo(w.connection, w.bank, w.usd, purse!.address, w.bank, 1n);

    await refuses(w.client.send(close, [w.user]), "TokenNotEmpty");
    const before = await w.dollars(w.user.publicKey);
    await w.client.send(withdraw, [w.user]);
    expect(await w.dollars(w.user.publicKey)).toBe(before + usdc(20));
    await w.client.send(await w.client.buildClosePurseIxs(parties), [w.user]);
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toBeNull();
    expect(await w.client.buildWithdrawIxs(parties)).toEqual([]);
  });

  it("does not stop the user from taking only part of it", async () => {
    const oath = await w.fundedOath();
    const parties = { user: w.user.publicKey, oath, amount: usdc(15) };
    await w.client.send(await w.client.buildWithdrawIxs(parties), [w.user]);
    await w.pay(oath, usdc(5));
    await refuses(w.pay(oath, 1n), "TokenInsufficientFunds");
  });
});

describe("a bad judge key", () => {
  it("does not appear in the error", async () => {
    const secret = Keypair.generate().secretKey.slice(0, 40);
    const ruling = {
      initializedAt: w.now,
      oath: await w.createOath(),
      amount: 1n,
      evidenceHash: new Uint8Array(32),
    };
    let failure: unknown;
    try {
      buildSlashSignatureIx(ruling, { judgeSecretKey: secret });
    } catch (err) {
      failure = err;
    }
    expect(failure).toBeInstanceOf(Error);
    const text = String(failure) + JSON.stringify(failure);
    expect(text).not.toContain(Buffer.from(secret).toString("hex"));
    expect(text).not.toContain(secret.join(","));
  });
});
