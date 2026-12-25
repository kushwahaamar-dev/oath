import { usdc } from "@oath-protocol/sdk";
import { Keypair } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { HOUR, refuses, World } from "./world.js";

let w: World;
let owner: Keypair;
const judge = Keypair.generate().publicKey;
beforeEach(async () => {
  w = await World.start();
  owner = w.wallet();
  w.setUpgradeAuthority(owner.publicKey);
});

const init = async (by: Keypair, keeperFeeLamports = 0n) =>
  w.client.send(
    [
      await w.client.buildInitializeConfigIx({
        authority: by.publicKey,
        judge,
        keeperFeeLamports,
        minStakeLamports: 0n,
      }),
    ],
    [by],
  );
type Change = Omit<
  Parameters<World["client"]["buildUpdateConfigIx"]>[0],
  "authority"
>;
const update = async (change: Change, by = owner) =>
  w.client.send(
    [
      await w.client.buildUpdateConfigIx({
        authority: by.publicKey,
        ...change,
      }),
    ],
    [by],
  );

describe("protocol settings", () => {
  it("can only be started by the program's upgrade authority", async () => {
    await refuses(init(w.agent), "NotUpgradeAuthority");
    await refuses(init(owner, 10_000_001n), "KeeperFeeTooHigh");
    await init(owner, 10_000_000n);
    expect(await w.client.fetchConfig()).toMatchObject({
      authority: owner.publicKey,
      oraclePubkey: judge,
      paused: false,
      initializedAt: w.now,
    });
    await refuses(init(owner), "AlreadyInUse");
  });

  it("cannot be started at all once the program is locked against upgrades", async () => {
    w.setUpgradeAuthority(null);
    await refuses(init(owner), "NotUpgradeAuthority");
  });

  it("can only be changed by their owner, who can hand them on", async () => {
    await init(owner);
    await refuses(update({ paused: true }, w.agent), "UnauthorizedSigner");
    await refuses(
      update({ keeperFeeLamports: 10_000_001n }),
      "KeeperFeeTooHigh",
    );
    await update({ newAuthority: w.bank.publicKey, judge: w.bank.publicKey });
    await refuses(update({ paused: true }), "UnauthorizedSigner");
    await update({ paused: true }, w.bank);
  });

  it("can pause new oaths, but not the ones people already have", async () => {
    await init(owner);
    const oath = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
    const helper = w.wallet();
    await update({ paused: true });
    await refuses(w.createOath(), "ProtocolPaused");
    const { ix } = await w.client.buildDelegateOathIx({
      delegator: w.agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: oath,
      oathId: w.newId(),
      terms: w.terms({ expiry: w.now + HOUR }),
    });
    await refuses(w.client.send([ix], [w.agent, helper]), "ProtocolPaused");
    await w.pay(oath, usdc(5));
    await w.client.send(
      await w.client.buildClosePurseIxs({ user: w.user.publicKey, oath }),
      [w.user],
    );
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(oath))],
      [w.user],
    );
  });

  it("can set a minimum stake for oaths and sub-oaths", async () => {
    await init(owner);
    await update({ minStakeLamports: 10_000_001n });
    await refuses(w.createOath(), "StakeBelowMinimum");
    const oath = await w.createOath({
      stakeAmount: 10_000_001n,
      actionTypes: ["Payment", "Delegate"],
    });
    const helper = w.wallet();
    const delegate = async (stakeAmount: bigint) => {
      const { ix } = await w.client.buildDelegateOathIx({
        delegator: w.agent.publicKey,
        subAgent: helper.publicKey,
        parentOath: oath,
        oathId: w.newId(),
        terms: w.terms({ expiry: w.now + HOUR, stakeAmount }),
      });
      return w.client.send([ix], [w.agent, helper]);
    };
    await refuses(delegate(10_000_000n), "StakeBelowMinimum");
    await delegate(10_000_001n);
  });
});
