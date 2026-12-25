import { PROGRAM_PATH } from "@oath-protocol/sandbox";
import {
  buildSlashSignatureIx,
  buildSlashMessage,
  type SlashRuling,
} from "@oath-protocol/sdk";
import {
  Ed25519Program,
  Keypair,
  type PublicKey,
  TransactionInstruction,
} from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { DAY, refuses, World } from "./world.js";

const STAKE = 10_000_000;

let w: World;
let judge: Keypair;
let oath: PublicKey;
beforeEach(async () => {
  w = await World.start();
  judge = Keypair.generate();
  w.setUpgradeAuthority(w.bank.publicKey);
  await w.client.send(
    [
      await w.client.buildInitializeConfigIx({
        authority: w.bank.publicKey,
        judge: judge.publicKey,
        keeperFeeLamports: 1_000_000n,
        minStakeLamports: 0n,
      }),
    ],
    [w.bank],
  );
  await w.client.send(
    [
      await w.client.buildRegisterAgentIx({
        authority: w.agent.publicKey,
        agent: w.agent.publicKey,
        name: "Shopper",
      }),
    ],
    [w.agent],
  );
  oath = await w.createOath();
});

const sol = (key: PublicKey) => w.connection.getBalance(key);
const profile = async () =>
  (await w.client.fetchAgentProfile(w.agent.publicKey))!;
const evidenceHash = new Uint8Array(32).fill(7);

async function slashIxs(over: Partial<SlashRuling> & { judge?: Keypair } = {}) {
  return w.client.buildSlashIxs({
    ...(await w.oath(oath)),
    slasher: w.bank.publicKey,
    amount: over.amount ?? BigInt(STAKE),
    evidenceHash,
    judgeSecretKey: (over.judge ?? judge).secretKey,
  });
}

describe("the agent's stake", () => {
  it("is locked when the oath starts and returned when the user ends it", async () => {
    const before = await sol(w.agent.publicKey);
    expect(await sol((await w.oath(oath)).stakeVault)).toBe(STAKE);
    const revoke = await w.client.buildRevokeOathIx(await w.oath(oath));
    await w.client.send([revoke], [w.user]);
    expect((await sol(w.agent.publicKey)) - before).toBe(STAKE);
    expect((await w.oath(oath)).status).toBe("Revoked");
    expect(await profile()).toMatchObject({
      oathsCreated: 1n,
      oathsRevoked: 1n,
    });
    await refuses(w.client.send([revoke], [w.user]), "OathNotActive");
  });

  it("is returned when the user confirms the job is done", async () => {
    const before = await sol(w.agent.publicKey);
    const fulfill = await w.client.buildFulfillOathIx(await w.oath(oath));
    await w.client.send([fulfill], [w.user]);
    expect((await sol(w.agent.publicKey)) - before).toBe(STAKE);
    expect((await w.oath(oath)).status).toBe("Fulfilled");
    expect(await profile()).toMatchObject({
      oathsFulfilled: 1n,
      totalStakeLamports: 10_000_000n,
    });
    await refuses(w.client.send([fulfill], [w.user]), "OathNotActive");
  });

  it("can only be released early by the user", async () => {
    const stranger = w.wallet();
    const parties = { ...(await w.oath(oath)), user: stranger.publicKey };
    for (const ix of [
      await w.client.buildRevokeOathIx(parties),
      await w.client.buildFulfillOathIx(parties),
    ]) {
      await refuses(w.client.send([ix], [stranger]), "UnauthorizedSigner");
    }
  });

  it("can only go to the agent that posted it", async () => {
    const parties = { ...(await w.oath(oath)), agent: w.thief };
    for (const ix of [
      await w.client.buildRevokeOathIx(parties),
      await w.client.buildFulfillOathIx(parties),
    ]) {
      await refuses(w.client.send([ix], [w.user]), "UnauthorizedSigner");
    }
    w.advance(2 * DAY);
    const expire = await w.client.buildExpireOathIx({
      ...parties,
      keeper: w.bank.publicKey,
    });
    await refuses(w.client.send([expire], [w.bank]), "UnauthorizedSigner");
  });

  it("cannot be used by the agent to block its own ending", async () => {
    const second = await w.createOath({}, { oathId: 2n });
    const third = await w.createOath({}, { oathId: 3n });
    const view = await w.oath(oath);
    // Nothing can be sent to a program, and whoever holds a key can deploy one
    // at its address.
    w.svm.addProgramFromFile(w.agent.publicKey, PROGRAM_PATH);

    await w.client.send([await w.client.buildRevokeOathIx(view)], [w.user]);
    expect((await w.oath(oath)).status).toBe("Revoked");
    await w.client.send(
      [await w.client.buildFulfillOathIx(await w.oath(second))],
      [w.user],
    );
    const before = await sol(w.user.publicKey);
    const slash = await w.client.buildSlashIxs({
      ...(await w.oath(third)),
      slasher: w.bank.publicKey,
      amount: 4_000_000n,
      evidenceHash,
      judgeSecretKey: judge.secretKey,
    });
    await w.client.send(slash, [w.bank]);
    // What the agent's address cannot take goes to the user.
    expect((await sol(w.user.publicKey)) - before).toBe(STAKE);

    w.advance(DAY);
    const beforeClose = await sol(w.user.publicKey);
    await w.client.send(
      [
        await w.client.buildCloseOathIx({
          oathPda: oath,
          user: w.user.publicKey,
        }),
      ],
      [w.user],
    );
    expect((await sol(w.user.publicKey)) - beforeClose).toBeGreaterThan(STAKE);
  });

  it("goes home even when the agent's wallet is empty", async () => {
    const poor = w.wallet(0);
    w.svm.airdrop(poor.publicKey, BigInt(STAKE));
    const theirs = await w.createOath({}, { agent: poor });
    expect(await sol(poor.publicKey)).toBe(0);
    // One coin left over is too little to open an account with, so the user
    // gets it too instead of the ruling failing.
    const before = await sol(w.user.publicKey);
    const slash = await w.client.buildSlashIxs({
      ...(await w.oath(theirs)),
      slasher: w.bank.publicKey,
      amount: BigInt(STAKE) - 1n,
      evidenceHash,
      judgeSecretKey: judge.secretKey,
    });
    await w.client.send(slash, [w.bank]);
    expect((await sol(w.user.publicKey)) - before).toBe(STAKE);
  });

  it("stays for a day after expiry, then anyone can return it for a fee", async () => {
    const keeper = w.wallet();
    const expire = async () =>
      w.client.send(
        [
          await w.client.buildExpireOathIx({
            ...(await w.oath(oath)),
            keeper: keeper.publicKey,
          }),
        ],
        [w.bank, keeper],
      );
    w.advance(DAY - 1);
    await refuses(expire(), "OathNotExpired");
    w.advance(1);
    await refuses(expire(), "ClaimWindowOpen");
    w.advance(DAY - 1);
    await refuses(expire(), "ClaimWindowOpen");
    w.advance(1);
    const before = [await sol(w.agent.publicKey), await sol(keeper.publicKey)];
    await expire();
    expect((await sol(w.agent.publicKey)) - before[0]!).toBe(STAKE - 1_000_000);
    expect((await sol(keeper.publicKey)) - before[1]!).toBe(1_000_000);
    expect((await w.oath(oath)).status).toBe("Expired");
    await refuses(expire(), "OathNotActive");
  });

  it("cannot be moved while leaving the agent's record or the settings out", async () => {
    w.advance(2 * DAY);
    const view = await w.oath(oath);
    const swap = (ix: TransactionInstruction, from: string, to: PublicKey) => {
      const i = { revoke: 4, config: 4, slash: 7 }[from]!;
      ix.keys[i]!.pubkey = to;
      return ix;
    };
    const revoke = swap(
      await w.client.buildRevokeOathIx(view),
      "revoke",
      w.thief,
    );
    await refuses(w.client.send([revoke], [w.user]), "ConstraintSeeds");
    const expire = swap(
      await w.client.buildExpireOathIx({ ...view, keeper: w.bank.publicKey }),
      "config",
      w.thief,
    );
    await refuses(w.client.send([expire], [w.bank]), "ConstraintSeeds");
  });
});

describe("the judge's ruling", () => {
  it("moves the awarded part to the user and the rest back to the agent", async () => {
    const before = [await sol(w.user.publicKey), await sol(w.agent.publicKey)];
    await w.client.send(await slashIxs({ amount: 4_000_000n }), [w.bank]);
    expect((await sol(w.user.publicKey)) - before[0]!).toBe(4_000_000);
    expect((await sol(w.agent.publicKey)) - before[1]!).toBe(6_000_000);
    expect((await w.oath(oath)).status).toBe("Slashed");
    expect(await profile()).toMatchObject({
      oathsSlashed: 1n,
      totalSlashedLamports: 4_000_000n,
    });
  });

  it("still counts in the day after expiry, and not once the stake is gone", async () => {
    w.advance(2 * DAY - 1);
    const ixs = await slashIxs();
    await w.client.send(ixs, [w.bank]);
    await refuses(w.client.send(ixs, [w.bank]), "OathNotActive");
  });

  it("must come from the judge", async () => {
    await refuses(
      w.client.send(await slashIxs({ judge: w.agent }), [w.bank]),
      "InvalidSlashProof",
    );
    await w.client.send(await slashIxs(), [w.bank]);
  });

  it("must be for this oath, this amount and this evidence", async () => {
    const other = await w.createOath({}, { oathId: 2n });
    const [, slash] = await slashIxs({ amount: 5_000_000n });
    const ruling = { oath, amount: 5_000_000n, evidenceHash };
    const signed = (over: Partial<SlashRuling>) =>
      buildSlashSignatureIx(
        { ...ruling, ...over },
        { judgeSecretKey: judge.secretKey },
      );
    for (const wrong of [
      { oath: other },
      { amount: 5_000_001n },
      { evidenceHash: new Uint8Array(32) },
    ]) {
      await refuses(
        w.client.send([signed(wrong), slash], [w.bank]),
        "InvalidSlashProof",
      );
    }
    // The same 85 bytes without the "oath:slash:v1" tag in front.
    const untagged = Ed25519Program.createInstructionWithPrivateKey({
      privateKey: judge.secretKey,
      message: buildSlashMessage(ruling).subarray(13),
    });
    await refuses(
      w.client.send([untagged, slash], [w.bank]),
      "InvalidSlashProof",
    );
    await w.client.send([signed({}), slash], [w.bank]);
  });

  it("must be a real signature check, first in the transaction", async () => {
    const [signature, slash] = await slashIxs();
    await refuses(w.client.send([slash], [w.bank]), "InvalidSlashProof");
    await refuses(
      w.client.send([slash, signature], [w.bank]),
      "InvalidSlashProof",
    );

    // Same bytes, but the offsets tell the signature program to read a key and
    // message from another instruction, so it checks something else.
    const real = buildSlashSignatureIx(
      { oath, amount: BigInt(STAKE), evidenceHash },
      { judgeSecretKey: w.agent.secretKey },
    );
    for (const field of [4, 8, 14]) {
      const data = Buffer.from(signature.data);
      data.writeUInt16LE(1, field);
      const forged = new TransactionInstruction({ ...signature, data });
      await expect(
        w.client.send([forged, slash, real], [w.bank]),
      ).rejects.toThrow();
      expect((await w.oath(oath)).status).toBe("Active");
    }
    await w.client.send([signature, slash], [w.bank]);
  });

  it("cannot be fed a made-up list of instructions", async () => {
    const [signature, slash] = await slashIxs();
    const sysvar = slash.keys.findIndex((k) =>
      k.pubkey.toBase58().startsWith("Sysvar1nstructions"),
    );
    slash.keys[sysvar]!.pubkey = w.thief;
    await refuses(
      w.client.send([signature, slash], [w.bank]),
      "ConstraintAddress",
    );
  });

  it("must award something, and no more than the stake", async () => {
    for (const amount of [0n, BigInt(STAKE) + 1n]) {
      await refuses(
        w.client.send(await slashIxs({ amount }), [w.bank]),
        "InvalidSlashAmount",
      );
    }
  });
});
