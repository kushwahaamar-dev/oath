import { deriveAgentProfilePda, usdc } from "@oath-protocol/sdk";
import type {
  Keypair,
  PublicKey,
  TransactionInstruction,
} from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { DAY, HOUR, World } from "./world.js";

const STAKE = 10_000_000;

let w: World;
/** Pays the network fees, so that every other balance moves by exact amounts. */
let payer: Keypair;
beforeEach(async () => {
  w = await World.start();
  payer = w.wallet();
});

const sol = (key: PublicKey) => w.connection.getBalance(key);
const rentOf = async (key: PublicKey) => {
  const { data } = (await w.connection.getAccountInfo(key))!;
  return Number(w.svm.minimumBalanceForRentExemption(BigInt(data.length)));
};

/** Send, and say how much each of these wallets gained. */
async function gains(
  wallets: PublicKey[],
  ix: TransactionInstruction,
  signers: Keypair[] = [],
) {
  const before = await Promise.all(wallets.map(sol));
  await w.client.send([ix], [payer, ...signers]);
  const after = await Promise.all(wallets.map(sol));
  return after.map((lamports, i) => lamports - before[i]!);
}

describe("what an oath costs", () => {
  it("is rent that comes back, except for receipts and the agent's name", async () => {
    const [user, agent] = [w.user.publicKey, w.agent.publicKey];
    const register = await w.client.buildRegisterAgentIx({
      authority: agent,
      agent,
      name: "Shopper",
    });
    const [forName] = await gains([agent], register, [w.agent]);
    expect(forName).toBe(-(await rentOf(deriveAgentProfilePda(agent)[0])));

    const { ix: create, oath } = await w.client.buildCreateOathIx({
      user,
      agent,
      oathId: w.newId(),
      terms: w.terms({ actionTypes: ["Payment", "Delegate"] }),
    });
    const created = await gains([user, agent], create, [w.user, w.agent]);
    const rent = await rentOf(oath);
    expect(created).toEqual([-rent, -STAKE]);

    const { ix: record, receipt } =
      await w.client.buildRecordActionWithReceiptIx({
        agent,
        oath,
        expectedSeq: 1,
        actionType: "Payment",
        recipient: w.shop,
        amount: 1n,
      });
    const [forReceipt] = await gains([agent], record, [w.agent]);
    expect(forReceipt).toBe(-(await rentOf(receipt)));

    const helper = w.wallet();
    const { ix: hire, oath: child } = await w.client.buildDelegateOathIx({
      delegator: agent,
      subAgent: helper.publicKey,
      parentOath: oath,
      oathId: w.newId(),
      terms: w.terms({
        spendCap: usdc(8),
        perTxCap: usdc(2),
        expiry: w.now + HOUR,
      }),
    });
    const both = [agent, helper.publicKey];
    const signers = [w.agent, helper];
    expect(await gains(both, hire, signers)).toEqual([-rent, -STAKE]);
    const done = await w.client.buildFulfillOathIx(await w.oath(child));
    expect(await gains(both, done, [w.agent])).toEqual([0, STAKE]);

    w.advance(2 * DAY);
    const close = (oathPda: PublicKey, by: PublicKey) =>
      w.client.buildCloseOathIx({ oathPda, user: by });
    const expire = await w.client.buildExpireOathIx({
      ...(await w.oath(oath)),
      keeper: payer.publicKey,
    });
    expect(await gains([agent], expire)).toEqual([STAKE]);
    expect(await gains([agent], await close(child, agent), [w.agent])).toEqual([
      rent,
    ]);
    expect(await gains([user], await close(oath, user), [w.user])).toEqual([
      rent,
    ]);
    // The numbers docs/how-it-works.md gives.
    expect({ rent, forName, forReceipt }).toMatchInlineSnapshot(`
      {
        "forName": -1197375,
        "forReceipt": -654050,
        "rent": 2750100,
      }
    `);
  });

  it("includes a stake no smaller than the least an account can hold", async () => {
    const least = w.svm.minimumBalanceForRentExemption(0n);
    await expect(w.createOath({ stakeAmount: least - 1n })).rejects.toThrow(
      /InsufficientFundsForRent/,
    );
    await w.createOath({ stakeAmount: least });
  });
});
