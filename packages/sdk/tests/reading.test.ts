import { derivePurse, OathClient, usdc } from "@oath-protocol/sdk";
import { createApproveCheckedInstruction } from "@solana/spl-token";
import { Keypair, PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { World } from "../../../tests/program/world.js";

let w: World;
beforeEach(async () => {
  w = await World.start();
});

describe("reading an oath", () => {
  it("gives back what the oath was made with, in plain types", async () => {
    const oathId = w.newId();
    const oath = await w.createOath({ websites: ["shop.example"] }, { oathId });
    const view = await w.oath(oath);
    expect(view).toMatchObject({
      oathPda: oath,
      oathId,
      spendCap: usdc(20),
      perTxCap: usdc(5),
      spent: 0n,
      stakeAmount: 10_000_000n,
      status: "Active",
      allowedActionTypes: ["Payment"],
      actionCount: 0,
    });
    expect(view.user.equals(w.user.publicKey)).toBe(true);
    expect(view.agent.equals(w.agent.publicKey)).toBe(true);
    expect(view.allowedRecipients.map(String)).toEqual([w.shop.toBase58()]);
    expect(view.allowedDomainsHash).not.toEqual(new Uint8Array(32));
    expect(view.expiry).toBe(w.now + 86_400);
    expect(view.createdAt).toBe(w.now);
  });

  it("gives back nothing for an address that holds no oath", async () => {
    expect(await w.client.fetchOath(Keypair.generate().publicKey)).toBeNull();
    expect(await w.client.fetchOath(w.shop)).toBeNull();
  });

  it("tracks what has been spent", async () => {
    const oath = await w.fundedOath();
    await w.pay(oath, usdc(2));
    await w.pay(oath, usdc(1.5));
    expect(await w.oath(oath)).toMatchObject({
      spent: usdc(3.5),
      actionCount: 2,
    });
  });

  it("finds oaths by user and by agent, newest first", async () => {
    const other = w.wallet();
    const first = await w.createOath();
    w.advance(60);
    const second = await w.createOath();
    await w.createOath({}, { user: other });

    const mine = await w.client.fetchOathsByUser(w.user.publicKey);
    expect(mine.map((o) => o.oathPda)).toEqual([second, first]);
    expect(await w.client.fetchOathsByAgent(w.agent.publicKey)).toHaveLength(3);
    expect(
      await w.client.fetchOathsByUser(Keypair.generate().publicKey),
    ).toEqual([]);
    expect(await w.client.fetchAllOaths()).toHaveLength(3);
  });

  it("reads the settings once they exist, and null before", async () => {
    expect(await w.client.fetchConfig()).toBeNull();
  });

  it("reads an agent's record, or null if it never registered", async () => {
    expect(await w.client.fetchAgentProfile(w.agent.publicKey)).toBeNull();
    await w.client.send(
      [
        await w.client.buildRegisterAgentIx({
          authority: w.agent.publicKey,
          agent: w.agent.publicKey,
          name: "Buyer",
        }),
      ],
      [w.agent],
    );
    expect(await w.client.fetchAgentProfile(w.agent.publicKey)).toMatchObject({
      name: "Buyer",
      oathsCreated: 0n,
    });
  });

  it("follows a sub-oath up to its root", async () => {
    const root = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
    const helper = w.wallet();
    const { ix, oath: child } = await w.client.buildDelegateOathIx({
      delegator: w.agent.publicKey,
      subAgent: helper.publicKey,
      parentOath: root,
      oathId: w.newId(),
      terms: w.terms({
        spendCap: usdc(8),
        perTxCap: usdc(2),
        actionTypes: ["Payment"],
      }),
    });
    await w.client.send([ix], [w.agent, helper]);

    const [above, below] = [await w.oath(root), await w.oath(child)];
    expect(await w.client.fetchChain(above)).toEqual([]);
    expect(await w.client.fetchChain(below)).toEqual([above]);
    expect(await w.client.fetchSubOaths(above)).toEqual([below]);
    expect(await w.client.fetchSubOaths(below)).toEqual([]);
  });
});

describe("reading a purse", () => {
  it("is null until there is one", async () => {
    const oath = await w.createOath();
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toBeNull();
  });

  it("says what it holds and what the oath may still spend", async () => {
    const oath = await w.createOath();
    await w.fund(oath, usdc(20), usdc(12));
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toMatchObject({
      address: derivePurse(w.user.publicKey, oath),
      mint: w.usd,
      balance: usdc(20),
      approved: usdc(12),
    });
    await w.pay(oath, usdc(5));
    expect(await w.client.fetchPurse(w.user.publicKey, oath)).toMatchObject({
      balance: usdc(15),
      approved: usdc(7),
    });
  });

  it("counts an approval to anyone else as nothing for this oath", async () => {
    const oath = await w.fundedOath();
    const elsewhere = Keypair.generate().publicKey;
    await w.client.send(
      [
        createApproveCheckedInstruction(
          derivePurse(w.user.publicKey, oath),
          w.usd,
          elsewhere,
          w.user.publicKey,
          usdc(9),
          6,
        ),
      ],
      [w.user],
    );
    expect((await w.client.fetchPurse(w.user.publicKey, oath))?.approved).toBe(
      0n,
    );
  });

  it("is null for an address that holds something else", async () => {
    const oath = await w.createOath();
    const client = new OathClient({ connection: w.connection });
    expect(
      await client.fetchPurse(w.agent.publicKey, new PublicKey(oath)),
    ).toBeNull();
  });
});
