import {
  deriveDelegationLinkPda,
  deriveVaultPda,
  usdc,
} from "@oath-protocol/sdk";
import {
  Keypair,
  PublicKey,
  type Signer,
  TransactionInstruction,
} from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { DAY, HOUR, World } from "../program/world.js";

/**
 * For each instruction that touches oaths, put a different account in each
 * slot in turn (a stranger, another oath, its vault, its link, the purse,
 * the shop's account) and send it. Each must fail. A signer slot is also tried
 * with a stranger who signs for themselves.
 */

async function setup() {
  const w = await World.start();
  const helper = w.wallet();
  const other = w.wallet();
  const root = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
  const rival = await w.createOath(
    { actionTypes: ["Payment", "Delegate"] },
    { oathId: 2n },
  );
  await w.fund(rival, usdc(20));
  const sub = async (parent: PublicKey, to: Keypair, id: bigint) => {
    const { ix, oath } = await w.client.buildDelegateOathIx({
      delegator: w.agent.publicKey,
      subAgent: to.publicKey,
      parentOath: parent,
      oathId: id,
      terms: w.terms({
        spendCap: usdc(4),
        perTxCap: usdc(2),
        expiry: w.now + HOUR,
        allowedActionTypes: ["Payment", "Delegate"],
      }),
    });
    await w.client.send([ix], [w.agent, to]);
    return oath;
  };
  const child = await sub(root, helper, 1n);
  const dying = await sub(root, other, 2n);
  const rivalChild = await sub(rival, other, 3n);
  const purse = (await w.client.fetchPurse(w.user.publicKey, root))!.address;
  const rivalPurse = (await w.client.fetchPurse(w.user.publicKey, rival))!
    .address;
  const decoys = [
    w.thief,
    w.shop,
    root,
    rival,
    child,
    rivalChild,
    deriveVaultPda(root)[0],
    deriveVaultPda(rival)[0],
    deriveVaultPda(child)[0],
    deriveDelegationLinkPda(child)[0],
    deriveDelegationLinkPda(rivalChild)[0],
    purse,
    rivalPurse,
    w.usd,
    helper.publicKey,
    w.agent.publicKey,
    w.user.publicKey,
  ];
  return { w, helper, other, root, child, dying, rivalChild, decoys };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** How long to wait before the instruction makes sense, and the instruction. */
const SCENES: {
  name: string;
  wait: number;
  /** Slots anyone may fill, because the instruction is open to everyone. */
  open?: number[];
  make: (s: Setup) => Promise<[TransactionInstruction, ...Signer[]]>;
}[] = [
  {
    name: "pay by a sub-oath",
    wait: 0,
    make: async (s) => [
      await s.w.payIx(s.child, usdc(1), { agent: s.helper.publicKey }),
      s.w.bank,
      s.helper,
    ],
  },
  {
    name: "pay by the root",
    wait: 0,
    make: async (s) => [await s.w.payIx(s.root, usdc(1)), s.w.bank, s.w.agent],
  },
  {
    name: "delegate",
    wait: 0,
    make: async (s) => [
      (
        await s.w.client.buildDelegateOathIx({
          delegator: s.w.agent.publicKey,
          subAgent: s.other.publicKey,
          parentOath: s.root,
          oathId: 77n,
          terms: s.w.terms({
            spendCap: usdc(2),
            perTxCap: usdc(1),
            expiry: s.w.now + HOUR,
            allowedActionTypes: ["Payment"],
          }),
        })
      ).ix,
      s.w.agent,
      s.other,
    ],
  },
  {
    name: "record action",
    wait: 0,
    open: [1],
    make: async (s) => [
      await s.w.client.buildRecordActionIx({
        agent: s.w.agent.publicKey,
        oath: s.root,
        actionType: "Payment",
        recipient: s.w.shop,
        amount: usdc(1),
      }),
      s.w.agent,
    ],
  },
  {
    name: "extend",
    wait: 0,
    make: async (s) => [
      await s.w.client.buildExtendOathIx({
        user: s.w.user.publicKey,
        oath: s.root,
        newSpendCap: usdc(30),
      }),
      s.w.user,
    ],
  },
  {
    name: "revoke",
    wait: 0,
    make: async (s) => [
      await s.w.client.buildRevokeOathIx(await s.w.oath(s.root)),
      s.w.user,
    ],
  },
  {
    name: "fulfill",
    wait: 0,
    make: async (s) => [
      await s.w.client.buildFulfillOathIx(await s.w.oath(s.root)),
      s.w.user,
    ],
  },
  {
    name: "settle",
    wait: 2 * HOUR,
    make: async (s) => [
      await s.w.client.buildSettleDelegationIx(
        (await s.w.client.fetchDelegationLink(s.dying))!,
      ),
      s.w.bank,
    ],
  },
  {
    name: "settle in another tree",
    wait: 2 * HOUR,
    make: async (s) => [
      await s.w.client.buildSettleDelegationIx(
        (await s.w.client.fetchDelegationLink(s.rivalChild))!,
      ),
      s.w.bank,
    ],
  },
  {
    name: "close a sub-oath",
    wait: 2 * DAY,
    make: async (s) => {
      await s.w.client.send(
        [
          await s.w.client.buildSettleDelegationIx(
            (await s.w.client.fetchDelegationLink(s.dying))!,
          ),
        ],
        [s.w.bank],
      );
      await s.w.client.send(
        [
          await s.w.client.buildExpireOathIx({
            ...(await s.w.oath(s.dying)),
            keeper: s.w.bank.publicKey,
          }),
        ],
        [s.w.bank],
      );
      return [
        await s.w.client.buildCloseOathIx({
          oathPda: s.dying,
          user: s.w.agent.publicKey,
        }),
        s.w.agent,
      ];
    },
  },
  {
    name: "expire",
    wait: 2 * DAY,
    open: [0],
    make: async (s) => [
      await s.w.client.buildExpireOathIx({
        ...(await s.w.oath(s.root)),
        keeper: s.w.bank.publicKey,
      }),
      s.w.bank,
    ],
  },
  {
    name: "expire a sub-oath",
    wait: 2 * DAY,
    open: [0],
    make: async (s) => [
      await s.w.client.buildExpireOathIx({
        ...(await s.w.oath(s.child)),
        keeper: s.w.bank.publicKey,
      }),
      s.w.bank,
    ],
  },
  {
    name: "cascade",
    wait: 0,
    open: [0],
    make: async (s) => {
      await s.w.client.send(
        [await s.w.client.buildRevokeOathIx(await s.w.oath(s.root))],
        [s.w.user],
      );
      return [
        await s.w.client.buildCascadeRevokeDelegatedIx({
          ...(await s.w.client.fetchDelegationLink(s.child))!,
          caller: s.w.bank.publicKey,
        }),
        s.w.bank,
      ];
    },
  },
  {
    name: "close the root",
    wait: 2 * DAY,
    make: async (s) => {
      await s.w.client.send(
        [await s.w.client.buildRevokeOathIx(await s.w.oath(s.root))],
        [s.w.user],
      );
      return [
        await s.w.client.buildCloseOathIx({
          oathPda: s.root,
          user: s.w.user.publicKey,
        }),
        s.w.user,
      ];
    },
  },
];

describe("an account in the wrong slot", () => {
  it.each(SCENES.map((x) => x.name))(
    "never makes %s work",
    async (name) => {
      const scene = SCENES.find((x) => x.name === name)!;
      const st = await setup();
      const { w, decoys } = st;
      w.advance(scene.wait);
      const [ix0, ...signers0] = await scene.make(st);
      const c = { name, ix: ix0, signers: signers0 };
      const attacker = Keypair.generate();
      w.svm.airdrop(attacker.publicKey, 10_000_000_000n);
      const worked: string[] = [];
      let tried = 0;
      for (let i = 0; i < c.ix.keys.length; i++) {
        const meta = c.ix.keys[i]!;
        if (scene.open?.includes(i)) continue;
        for (const decoy of [...decoys, attacker.publicKey]) {
          if (decoy.equals(meta.pubkey)) continue;
          if (meta.isSigner && !decoy.equals(attacker.publicKey)) continue;
          const keys = c.ix.keys.map((k) => ({ ...k }));
          keys[i]!.pubkey = decoy;
          const ix = new TransactionInstruction({
            programId: c.ix.programId,
            keys,
            data: c.ix.data,
          });
          const signers = meta.isSigner
            ? [
                ...new Map(
                  c.signers
                    .map((s) =>
                      s.publicKey.equals(meta.pubkey) ? attacker : s,
                    )
                    .map((s) => [s.publicKey.toBase58(), s]),
                ).values(),
              ]
            : c.signers;
          tried++;
          const ok = await w.client.send([ix], signers).then(
            () => true,
            () => false,
          );
          if (ok)
            worked.push(
              `${c.name}: slot ${i} <- ${decoy.toBase58().slice(0, 6)}`,
            );
        }
      }
      expect(tried, c.name).toBeGreaterThan(0);
      expect(worked, c.name).toEqual([]);
      // The instruction itself works in this state, so the refusals above are about the swap.
      await w.client.send([c.ix], c.signers);
    },
    120_000,
  );
});
