import { buildSlashSignatureIx, usdc } from "@oath-protocol/sdk";
import { Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { DAY, HOUR, refuses, World } from "../program/world.js";

const STAKE = 10_000_000;
const FEE = 1_000_000;
const evidenceHash = new Uint8Array(32).fill(7);

let w: World;
let judge: Keypair;
const sol = (key: PublicKey) => w.connection.getBalance(key);

async function startWorld(judgeKey = Keypair.generate(), keeperFee = FEE) {
  const world = await World.start();
  world.setUpgradeAuthority(world.bank.publicKey);
  await world.client.send(
    [
      await world.client.buildInitializeConfigIx({
        authority: world.bank.publicKey,
        judge: judgeKey.publicKey,
        keeperFeeLamports: BigInt(keeperFee),
        minStakeLamports: 0n,
      }),
    ],
    [world.bank],
  );
  return world;
}

async function rule(oath: PublicKey, amount: bigint, world = w, key = judge) {
  return world.client.buildSlashIxs({
    ...(await world.oath(oath)),
    slasher: world.bank.publicKey,
    amount,
    evidenceHash,
    judgeSecretKey: key.secretKey,
  });
}

beforeEach(async () => {
  judge = Keypair.generate();
  w = await startWorld(judge);
});

describe("a signed ruling is carried out on the wrong oath", () => {
  it("BUG: a ruling signed for a closed oath is carried out on a new oath with the same id", async () => {
    const first = await w.createOath();
    // The judge signed this and nobody has submitted it yet.
    const stale = await rule(first, 4_000_000n);
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(first))],
      [w.user],
    );
    w.advance(DAY);
    await w.client.send(
      [
        await w.client.buildCloseOathIx({
          oathPda: first,
          user: w.user.publicKey,
        }),
      ],
      [w.user],
    );
    expect(await w.client.fetchOath(first)).toBeNull();

    // Same user, same agent, same id: the address is the same.
    const second = await w.createOath();
    expect(second.equals(first)).toBe(true);
    const before = await sol(w.user.publicKey);
    await w.client.send(stale, [w.bank]);
    expect((await w.oath(second)).status).toBe("Slashed");
    expect((await sol(w.user.publicKey)) - before).toBe(4_000_000);
  });

  it("BUG: a ruling signed on one chain is carried out on another that uses the same judge key", async () => {
    // Same program address, same wallets, same oath id on two deployments.
    const other = await startWorld(judge);
    for (const key of [w.user, w.agent]) {
      other.svm.airdrop(key.publicKey, 10_000_000_000n);
    }
    await other.give(w.user.publicKey, usdc(1));
    const mine = await w.createOath();
    const theirs = await other.createOath({}, { user: w.user, agent: w.agent });
    expect(theirs.equals(mine)).toBe(true);
    const signedHere = await other.client.buildSlashIxs({
      ...(await w.oath(mine)),
      slasher: other.bank.publicKey,
      amount: 9_000_000n,
      evidenceHash,
      judgeSecretKey: judge.secretKey,
    });
    const before = await other.connection.getBalance(w.user.publicKey);
    await other.client.send(signedHere, [other.bank]);
    expect((await other.oath(theirs)).status).toBe("Slashed");
    expect((await other.connection.getBalance(w.user.publicKey)) - before).toBe(
      9_000_000,
    );
  });

  it("BUG: a ruling is still carried out long after the claim window, if nobody settled", async () => {
    const oath = await w.createOath();
    const signed = await rule(oath, BigInt(STAKE));
    w.advance(400 * DAY);
    const before = await sol(w.user.publicKey);
    await w.client.send(signed, [w.bank]);
    expect((await sol(w.user.publicKey)) - before).toBe(STAKE);
    expect((await w.oath(oath)).status).toBe("Slashed");
  });
});

describe("the judge's ruling and the agent's wallet", () => {
  it("BUG: an agent with an empty wallet loses the whole stake to a smaller ruling", async () => {
    const poor = w.wallet(0);
    const stake = 1_000_000;
    w.svm.airdrop(poor.publicKey, BigInt(stake));
    const oath = await w.createOath(
      { stakeAmount: BigInt(stake) },
      { agent: poor },
    );
    expect(await sol(poor.publicKey)).toBe(0);
    const before = await sol(w.user.publicKey);
    // 400,000 awarded, 600,000 should go back. 600,000 is below the 890,880
    // an empty account needs, so it goes to the user too.
    await w.client.send(await rule(oath, 400_000n), [w.bank]);
    expect((await sol(w.user.publicKey)) - before).toBe(stake);
    expect(await sol(poor.publicKey)).toBe(0);
  });
});

describe("returning an expired stake", () => {
  it("BUG: expiry cannot be settled when the agent's wallet is empty and its share is small", async () => {
    const poor = w.wallet(0);
    const stake = 1_500_000;
    w.svm.airdrop(poor.publicKey, BigInt(stake));
    const oath = await w.createOath(
      { stakeAmount: BigInt(stake) },
      { agent: poor },
    );
    w.advance(2 * DAY);
    const keeper = w.wallet();
    const expire = await w.client.buildExpireOathIx({
      ...(await w.oath(oath)),
      keeper: keeper.publicKey,
    });
    // 1,500,000 less the 1,000,000 fee leaves 500,000, too little for an empty account.
    await expect(w.client.send([expire], [keeper])).rejects.toThrow();
    expect((await w.oath(oath)).status).toBe("Active");
    expect(await sol((await w.oath(oath)).stakeVault)).toBe(stake);
  });

  it("BUG: a fee raised after the oath was made takes the agent's whole stake", async () => {
    const oath = await w.createOath();
    await w.client.send(
      [
        await w.client.buildUpdateConfigIx({
          authority: w.bank.publicKey,
          keeperFeeLamports: 10_000_000n,
        }),
      ],
      [w.bank],
    );
    w.advance(2 * DAY);
    const keeper = w.wallet();
    const agentBefore = await sol(w.agent.publicKey);
    const keeperBefore = await sol(keeper.publicKey);
    await w.client.send(
      [
        await w.client.buildExpireOathIx({
          ...(await w.oath(oath)),
          keeper: keeper.publicKey,
        }),
      ],
      [w.bank, keeper],
    );
    expect(await sol(w.agent.publicKey)).toBe(agentBefore);
    expect((await sol(keeper.publicKey)) - keeperBefore).toBe(STAKE);
  });
});

describe("the agent's record", () => {
  it("BUG: an agent that is also the user builds a clean record for the price of fees", async () => {
    const solo = w.wallet();
    await w.client.send(
      [
        await w.client.buildRegisterAgentIx({
          authority: solo.publicKey,
          agent: solo.publicKey,
          name: "Totally reliable",
        }),
      ],
      [solo],
    );
    const before = await sol(solo.publicKey);
    for (let id = 1n; id <= 5n; id++) {
      const { ix, oath } = await w.client.buildCreateOathIx({
        user: solo.publicKey,
        agent: solo.publicKey,
        oathId: id,
        terms: w.terms({ actionTypes: ["DataRead"] }),
      });
      const act = await w.client.buildRecordActionIx({
        agent: solo.publicKey,
        oath,
        actionType: "DataRead",
        recipient: w.shop,
        amount: 0n,
      });
      const done = await w.client.buildFulfillOathIx({
        oathPda: oath,
        user: solo.publicKey,
        agent: solo.publicKey,
      });
      await w.client.send([ix, act, done], [w.bank, solo]);
    }
    const profile = (await w.client.fetchAgentProfile(solo.publicKey))!;
    expect(profile).toMatchObject({ oathsCreated: 5n, oathsFulfilled: 5n });
    expect(profile.totalActionsRecorded).toBe(5n);
    w.advance(DAY + 1);
    for (let id = 1n; id <= 5n; id++) {
      const close = await w.client.buildCloseOathIx({
        oathPda: w.oathAddress(solo.publicKey, solo.publicKey, id),
        user: solo.publicKey,
      });
      await w.client.send([close], [w.bank, solo]);
    }
    // Stake and rent are back. The record stays, and the bank paid the fees.
    expect(before - (await sol(solo.publicKey))).toBe(0);
  });
});

const rent = (bytes: number) =>
  Number(w.svm.minimumBalanceForRentExemption(BigInt(bytes)));
// Less than this cannot be sent to an empty account.
const gift = (to: PublicKey) => w.svm.airdrop(to, BigInt(rent(0)));

describe("accounts a stranger funded before the user's transaction", () => {
  const pda = (seeds: (Buffer | Uint8Array)[]) =>
    PublicKey.findProgramAddressSync(seeds, w.client.programId)[0];

  it("do not stop an oath from being made, used, ended or closed", async () => {
    const oathAddress = w.oathAddress(w.user.publicKey, w.agent.publicKey);
    const vault = pda([Buffer.from("vault"), oathAddress.toBuffer()]);
    const profile = pda([Buffer.from("agent"), w.agent.publicKey.toBuffer()]);
    for (const account of [oathAddress, vault, profile]) gift(account);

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
    const oath = await w.createOath();
    const seq = Buffer.alloc(4);
    seq.writeUInt32LE(1);
    gift(pda([Buffer.from("receipt"), oath.toBuffer(), seq]));
    const { ix } = await w.client.buildRecordActionWithReceiptIx({
      agent: w.agent.publicKey,
      oath,
      expectedSeq: 1,
      actionType: "Payment",
      recipient: w.shop,
      amount: 1n,
    });
    await w.client.send([ix], [w.agent]);
    // The gift sat in the vault and goes to the agent with the stake.
    const before = await sol(w.agent.publicKey);
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.bank, w.user],
    );
    expect((await sol(w.agent.publicKey)) - before).toBe(STAKE + rent(0));
  });

  it("do not stop the settings from being started", async () => {
    const fresh = new World();
    fresh.usd = await fresh.createDollars(fresh.bank);
    fresh.setUpgradeAuthority(fresh.bank.publicKey);
    const config = PublicKey.findProgramAddressSync(
      [Buffer.from("config")],
      fresh.client.programId,
    )[0];
    fresh.svm.airdrop(config, 1n);
    await fresh.client.send(
      [
        await fresh.client.buildInitializeConfigIx({
          authority: fresh.bank.publicKey,
          judge: judge.publicKey,
          keeperFeeLamports: 0n,
          minStakeLamports: 0n,
        }),
      ],
      [fresh.bank],
    );
    expect((await fresh.client.fetchConfig())?.oraclePubkey.toBase58()).toBe(
      judge.publicKey.toBase58(),
    );
  });
});

describe("the judge's signature check", () => {
  it("is not satisfied by a judge key signing its own message with the agent's key", async () => {
    const oath = await w.createOath();
    const [, slash] = await rule(oath, BigInt(STAKE));
    for (const key of [w.agent, w.user, w.bank]) {
      const signed = buildSlashSignatureIx(
        { oath, amount: BigInt(STAKE), evidenceHash },
        { judgeSecretKey: key.secretKey },
      );
      await refuses(
        w.client.send([signed, slash], [w.bank]),
        "InvalidSlashProof",
      );
    }
  });

  it("cannot be paid twice, and a smaller ruling cannot be raised afterwards", async () => {
    const oath = await w.createOath();
    const small = await rule(oath, 1_000_000n);
    const big = await rule(oath, BigInt(STAKE));
    await w.client.send(small, [w.bank]);
    await refuses(w.client.send(big, [w.bank]), "OathNotActive");
    await refuses(w.client.send(small, [w.bank]), "OathNotActive");
  });

  it("cannot be used by the judge to take the stake for itself", async () => {
    // The user's address is fixed by the oath, so a ruling cannot redirect the award.
    const oath = await w.createOath();
    const [signature, slash] = await rule(oath, BigInt(STAKE));
    const userAt = slash.keys.findIndex((k) =>
      k.pubkey.equals(w.user.publicKey),
    );
    slash.keys[userAt]!.pubkey = judge.publicKey;
    await refuses(
      w.client.send([signature, slash], [w.bank]),
      "UnauthorizedSigner",
    );
  });
});

describe("who can name an agent or change the settings", () => {
  it("lets nobody but the agent's own key register or rename it", async () => {
    const register = (authority: Keypair, name: string) =>
      w.client.buildRegisterAgentIx({
        authority: authority.publicKey,
        agent: w.agent.publicKey,
        name,
      });
    // Without the agent's signature the transaction is not valid.
    const stranger = w.wallet();
    await expect(
      w.client.send([await register(stranger, "Shopper")], [stranger]),
    ).rejects.toThrow(/signature/i);
    await w.client.send([await register(w.agent, "Shopper")], [w.agent]);
    // Someone else signing as authority, with the agent's key, cannot take the profile over.
    const squatter = w.wallet();
    await refuses(
      w.client.send(
        [await register(squatter, "Mine now")],
        [squatter, w.agent],
      ),
      "UnauthorizedSigner",
    );
    expect((await w.client.fetchAgentProfile(w.agent.publicKey))?.name).toBe(
      "Shopper",
    );
  });

  it("lets a stranger neither change the judge nor the fee", async () => {
    const stranger = w.wallet();
    const ix = await w.client.buildUpdateConfigIx({
      authority: stranger.publicKey,
      judge: stranger.publicKey,
      keeperFeeLamports: 10_000_000n,
    });
    await refuses(w.client.send([ix], [stranger]), "UnauthorizedSigner");
  });
});

describe("what each step costs, in lamports", () => {
  it("is the rent of the accounts it opens plus the stake, and what comes back", async () => {
    const delta = async (keys: PublicKey[], run: () => Promise<unknown>) => {
      const before = await Promise.all(keys.map(sol));
      await run();
      const after = await Promise.all(keys.map(sol));
      return after.map((a, i) => a - before[i]!);
    };
    const size = async (k: PublicKey) =>
      (await w.connection.getAccountInfo(k))!.data.length;
    const fee = w.wallet(); // pays transaction fees, so every other delta is exact
    const send = (ixs: TransactionInstruction[], signers: Keypair[]) =>
      w.client.send(ixs, [fee, ...signers]);
    const keeper = w.wallet();
    const helper = w.wallet();
    const costs: Record<string, number[]> = {};

    // register_agent: the authority pays the profile's rent. Nothing can close it.
    const registerer = w.wallet();
    costs.register = await delta([registerer.publicKey], async () =>
      send(
        [
          await w.client.buildRegisterAgentIx({
            authority: registerer.publicKey,
            agent: registerer.publicKey,
            name: "x",
          }),
        ],
        [registerer],
      ),
    );
    const profileSize = await size(
      PublicKey.findProgramAddressSync(
        [Buffer.from("agent"), registerer.publicKey.toBuffer()],
        w.client.programId,
      )[0],
    );
    expect(-costs.register![0]!).toBe(rent(profileSize));

    // create_oath: the user pays the oath's rent, the agent pays the stake.
    const { ix: create, oath } = await w.client.buildCreateOathIx({
      user: w.user.publicKey,
      agent: w.agent.publicKey,
      oathId: 1n,
      terms: w.terms({ actionTypes: ["Payment", "Delegate"] }),
    });
    costs.create = await delta([w.user.publicKey, w.agent.publicKey], () =>
      send([create], [w.user, w.agent]),
    );
    const oathSize = await size(oath);
    expect(costs.create).toEqual([-rent(oathSize), -STAKE]);

    // record_action_with_receipt: the agent pays a receipt's rent, every time, for good.
    const { ix: receipt, receipt: receiptKey } =
      await w.client.buildRecordActionWithReceiptIx({
        agent: w.agent.publicKey,
        oath,
        expectedSeq: 1,
        actionType: "Payment",
        recipient: w.shop,
        amount: 1n,
      });
    costs.receipt = await delta([w.agent.publicKey], () =>
      send([receipt], [w.agent]),
    );
    expect(-costs.receipt![0]!).toBe(rent(await size(receiptKey)));

    // delegate_oath: the delegator pays the sub-oath and the link, the sub-agent the stake.
    const { ix: hire, oath: child } = await w.client.buildDelegateOathIx({
      delegator: w.agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: oath,
      oathId: 1n,
      terms: w.terms({
        spendCap: usdc(8),
        perTxCap: usdc(2),
        expiry: w.now + HOUR,
      }),
    });
    costs.delegate = await delta([w.agent.publicKey, helper.publicKey], () =>
      send([hire], [w.agent, helper]),
    );
    const linkKey = PublicKey.findProgramAddressSync(
      [Buffer.from("delegation"), child.toBuffer()],
      w.client.programId,
    )[0];
    const linkRent = rent(await size(linkKey));
    expect(costs.delegate).toEqual([-(rent(oathSize) + linkRent), -STAKE]);

    // settle_delegation: the link's rent goes back to the delegator.
    w.advance(HOUR);
    const link = (await w.client.fetchDelegationLink(child))!;
    costs.settle = await delta([w.agent.publicKey], async () =>
      send([await w.client.buildSettleDelegationIx(link)], []),
    );
    expect(costs.settle).toEqual([linkRent]);
    // The sub-agent's stake is still in its vault until someone ends the sub-oath.
    costs.endChild = await delta([helper.publicKey], async () =>
      send([await w.client.buildFulfillOathIx(await w.oath(child))], [w.agent]),
    );
    expect(costs.endChild).toEqual([STAKE]);

    // expire_oath: fee to the keeper, the rest to the agent.
    w.advance(2 * DAY);
    costs.expire = await delta(
      [w.agent.publicKey, keeper.publicKey],
      async () =>
        send(
          [
            await w.client.buildExpireOathIx({
              ...(await w.oath(oath)),
              keeper: keeper.publicKey,
            }),
          ],
          [keeper],
        ),
    );
    expect(costs.expire).toEqual([STAKE - FEE, FEE]);

    // close_oath: the oath's rent goes back to the user. The receipt's never does.
    costs.close = await delta([w.user.publicKey], async () =>
      send(
        [
          await w.client.buildCloseOathIx({
            oathPda: oath,
            user: w.user.publicKey,
          }),
        ],
        [w.user],
      ),
    );
    expect(costs.close).toEqual([rent(oathSize)]);
    expect(await sol(receiptKey)).toBe(rent(await size(receiptKey)));
    console.log(JSON.stringify({ profileSize, oathSize, costs }));
  });

  it("needs a stake of at least 890,880 lamports, because the vault is a bare account", async () => {
    await expect(w.createOath({ stakeAmount: 890_879n })).rejects.toThrow();
    await w.createOath({ stakeAmount: 890_880n });
  });
});
