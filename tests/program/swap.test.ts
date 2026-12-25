import {
  deriveAgentProfilePda,
  deriveConfigPda,
  derivePurse,
  deriveVaultPda,
  usdc,
} from "@oath-protocol/sdk";
import {
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  type Signer,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { DAY, HOUR, World } from "./world.js";

/**
 * For each of the program's instructions, put a different account in each slot
 * in turn (a stranger, another oath, a vault, a purse, the shop's account...)
 * and send it. Whatever the transaction does, nothing the decoy could gain by
 * it may have moved: every account that could be touched is read before and
 * after, and none may differ. A signer slot is also tried with a stranger who
 * signs for themselves.
 */

async function setup() {
  const w = await World.start();
  const helper = w.wallet();
  const other = w.wallet();
  const deep = w.wallet();
  const judge = Keypair.generate();
  w.setUpgradeAuthority(w.bank.publicKey);

  const types = ["Payment" as const, "Delegate" as const];
  const root = await w.fundedOath({ actionTypes: types });
  const rivalAgent = w.wallet();
  const rival = await w.createOath(
    { actionTypes: types },
    { agent: rivalAgent },
  );
  await w.fund(rival, usdc(20));
  const sub = async (
    parent: PublicKey,
    from: Keypair,
    to: Keypair,
    cap = usdc(4),
  ) => {
    const { ix, oath } = await w.client.buildDelegateOathIx({
      delegator: from.publicKey,
      subAgent: to.publicKey,
      parentOath: parent,
      chain: await w.client.fetchChain(await w.oath(parent)),
      oathId: w.newId(),
      terms: w.terms({
        spendCap: cap,
        perTxCap: usdc(2),
        expiry: w.now + HOUR,
        actionTypes: types,
      }),
    });
    await w.client.send([ix], [from, to]);
    return oath;
  };
  const child = await sub(root, w.agent, helper);
  const grandchild = await sub(child, helper, deep, usdc(2));
  const dying = await sub(root, w.agent, other);
  const rivalChild = await sub(rival, rivalAgent, other);

  const vault = (oath: PublicKey) => deriveVaultPda(oath)[0];
  const purseOf = (oath: PublicKey) => derivePurse(w.user.publicKey, oath);
  const wallets = [w.shop, w.thief, w.user.publicKey, w.agent.publicKey];
  const decoys = [
    ...wallets,
    helper.publicKey,
    other.publicKey,
    root,
    rival,
    child,
    grandchild,
    rivalChild,
    vault(root),
    vault(rival),
    vault(child),
    purseOf(root),
    purseOf(rival),
    w.usd,
    deriveConfigPda()[0],
    deriveAgentProfilePda(w.agent.publicKey)[0],
    deriveAgentProfilePda(helper.publicKey)[0],
    SystemProgram.programId,
    TOKEN_PROGRAM_ID,
    SYSVAR_INSTRUCTIONS_PUBKEY,
    SYSVAR_CLOCK_PUBKEY,
  ];
  const watched = [
    ...decoys,
    ...wallets.map((k) => getAssociatedTokenAddressSync(w.usd, k, true)),
    vault(dying),
    vault(grandchild),
    dying,
  ];
  return {
    w,
    helper,
    other,
    deep,
    judge,
    root,
    child,
    grandchild,
    dying,
    rivalChild,
    decoys,
    watched,
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

interface Scene {
  name: string;
  /** How long to wait before the instruction makes sense. */
  wait: number;
  /** Slots anyone may fill, because the instruction is open to everyone. */
  open?: number[];
  /** The last instruction is the one whose slots are swapped. */
  make: (s: Setup) => Promise<{
    ixs: TransactionInstruction[];
    signers: Signer[];
    /** Accounts the instruction creates, which must not appear either. */
    creates?: PublicKey[];
  }>;
}

const initialize = (s: Setup, judge: PublicKey) =>
  s.w.client.buildInitializeConfigIx({
    authority: s.w.bank.publicKey,
    judge,
    keeperFeeLamports: 1_000_000n,
    minStakeLamports: 0n,
  });

const withConfig = async (s: Setup) => {
  await s.w.client.send([await initialize(s, s.judge.publicKey)], [s.w.bank]);
};

const withProfile = async (s: Setup) => {
  await s.w.client.send(
    [
      await s.w.client.buildRegisterAgentIx({
        authority: s.w.agent.publicKey,
        agent: s.w.agent.publicKey,
        name: "Shopper",
      }),
    ],
    [s.w.agent],
  );
};

const SCENES: Scene[] = [
  {
    name: "initialize the config",
    wait: 0,
    make: async (s) => ({
      ixs: [await initialize(s, s.judge.publicKey)],
      signers: [s.w.bank],
      creates: [deriveConfigPda()[0]],
    }),
  },
  {
    name: "update the config",
    wait: 0,
    make: async (s) => {
      await withConfig(s);
      return {
        ixs: [
          await s.w.client.buildUpdateConfigIx({
            authority: s.w.bank.publicKey,
            paused: true,
            keeperFeeLamports: 5n,
          }),
        ],
        signers: [s.w.bank],
      };
    },
  },
  {
    name: "register an agent",
    wait: 0,
    open: [0],
    make: async (s) => ({
      ixs: [
        await s.w.client.buildRegisterAgentIx({
          authority: s.other.publicKey,
          agent: s.other.publicKey,
          name: "Newcomer",
        }),
      ],
      signers: [s.other],
      creates: [deriveAgentProfilePda(s.other.publicKey)[0]],
    }),
  },
  {
    name: "rename a registered agent",
    wait: 0,
    make: async (s) => {
      await withProfile(s);
      return {
        ixs: [
          await s.w.client.buildRegisterAgentIx({
            authority: s.w.agent.publicKey,
            agent: s.w.agent.publicKey,
            name: "Renamed",
          }),
        ],
        signers: [s.w.agent],
      };
    },
  },
  {
    name: "create an oath",
    wait: 0,
    make: async (s) => {
      await withConfig(s);
      await withProfile(s);
      const oathId = s.w.newId();
      const { ix, oath } = await s.w.client.buildCreateOathIx({
        user: s.w.user.publicKey,
        agent: s.other.publicKey,
        oathId,
        terms: s.w.terms(),
      });
      return {
        ixs: [ix],
        signers: [s.w.user, s.other],
        creates: [oath, deriveVaultPda(oath)[0]],
      };
    },
  },
  {
    name: "pay by a sub-oath two levels down",
    wait: 0,
    make: async (s) => ({
      ixs: [
        await s.w.payIx(s.grandchild, usdc(1), { agent: s.deep.publicKey }),
      ],
      signers: [s.deep],
    }),
  },
  {
    name: "pay by the root",
    wait: 0,
    make: async (s) => ({
      ixs: [await s.w.payIx(s.root, usdc(1))],
      signers: [s.w.agent],
    }),
  },
  {
    name: "record an action two levels down",
    wait: 0,
    make: async (s) => ({
      ixs: [
        await s.w.client.buildRecordActionIx({
          agent: s.deep.publicKey,
          oath: s.grandchild,
          chain: await s.w.client.fetchChain(await s.w.oath(s.grandchild)),
          actionType: "Payment",
          recipient: s.w.shop,
          amount: usdc(1),
        }),
      ],
      signers: [s.deep],
    }),
  },
  {
    name: "record an action with a receipt",
    wait: 0,
    make: async (s) => {
      const { ix, receipt } = await s.w.client.buildRecordActionWithReceiptIx({
        agent: s.deep.publicKey,
        oath: s.grandchild,
        chain: await s.w.client.fetchChain(await s.w.oath(s.grandchild)),
        expectedSeq: 1,
        actionType: "Payment",
        recipient: s.w.shop,
        amount: usdc(1),
      });
      return { ixs: [ix], signers: [s.deep], creates: [receipt] };
    },
  },
  {
    name: "extend the end date",
    wait: 0,
    make: async (s) => ({
      ixs: [
        await s.w.client.buildExtendOathIx({
          user: s.w.user.publicKey,
          agent: s.w.agent.publicKey,
          oath: s.root,
          newExpiry: s.w.now + 2 * DAY,
          newSpendCap: usdc(30),
        }),
      ],
      signers: [s.w.user, s.w.agent],
    }),
  },
  {
    name: "delegate from a sub-oath",
    wait: 0,
    make: async (s) => {
      await withConfig(s);
      const { ix, oath } = await s.w.client.buildDelegateOathIx({
        delegator: s.helper.publicKey,
        subAgent: s.other.publicKey,
        parentOath: s.child,
        chain: await s.w.client.fetchChain(await s.w.oath(s.child)),
        oathId: s.w.newId(),
        terms: s.w.terms({
          spendCap: usdc(1),
          perTxCap: usdc(1),
          expiry: s.w.now + HOUR / 2,
          actionTypes: ["Payment"],
        }),
      });
      return {
        ixs: [ix],
        signers: [s.helper, s.other],
        creates: [oath, deriveVaultPda(oath)[0]],
      };
    },
  },
  {
    name: "settle a sub-oath",
    wait: 2 * HOUR,
    // Any ended sub-oath of the same parent may be settled by anyone.
    open: [1],
    make: async (s) => ({
      ixs: [await s.w.client.buildSettleDelegationIx(await s.w.oath(s.dying))],
      signers: [],
    }),
  },
  {
    name: "settle in another tree",
    wait: 2 * HOUR,
    make: async (s) => ({
      ixs: [
        await s.w.client.buildSettleDelegationIx(await s.w.oath(s.rivalChild)),
      ],
      signers: [],
    }),
  },
  {
    name: "revoke",
    wait: 0,
    make: async (s) => ({
      ixs: [await s.w.client.buildRevokeOathIx(await s.w.oath(s.root))],
      signers: [s.w.user],
    }),
  },
  {
    name: "fulfill",
    wait: 0,
    make: async (s) => {
      await withProfile(s);
      return {
        ixs: [await s.w.client.buildFulfillOathIx(await s.w.oath(s.root))],
        signers: [s.w.user],
      };
    },
  },
  {
    name: "slash",
    wait: 0,
    open: [0],
    make: async (s) => {
      await withConfig(s);
      await withProfile(s);
      return {
        ixs: await s.w.client.buildSlashIxs({
          ...(await s.w.oath(s.root)),
          slasher: s.w.bank.publicKey,
          amount: 1_000_000n,
          evidenceHash: new Uint8Array(32).fill(3),
          judgeSecretKey: s.judge.secretKey,
        }),
        signers: [],
      };
    },
  },
  {
    name: "expire",
    wait: 2 * DAY,
    open: [0],
    make: async (s) => ({
      ixs: [
        await s.w.client.buildExpireOathIx({
          ...(await s.w.oath(s.root)),
          keeper: s.w.bank.publicKey,
        }),
      ],
      signers: [s.w.bank],
    }),
  },
  {
    name: "expire a sub-oath",
    wait: 2 * DAY,
    open: [0],
    make: async (s) => ({
      ixs: [
        await s.w.client.buildExpireOathIx({
          ...(await s.w.oath(s.child)),
          keeper: s.w.bank.publicKey,
        }),
      ],
      signers: [s.w.bank],
    }),
  },
  {
    name: "close a sub-oath",
    wait: 2 * DAY,
    make: async (s) => {
      const { oathPda, user, agent } = await s.w.oath(s.dying);
      await s.w.client.send(
        [
          await s.w.client.buildSettleDelegationIx(await s.w.oath(s.dying)),
          await s.w.client.buildExpireOathIx({
            oathPda,
            agent,
            keeper: s.w.bank.publicKey,
          }),
        ],
        [s.w.bank],
      );
      return {
        ixs: [await s.w.client.buildCloseOathIx({ oathPda, user })],
        signers: [s.w.agent],
      };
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
      return {
        ixs: [
          await s.w.client.buildCloseOathIx({
            oathPda: s.root,
            user: s.w.user.publicKey,
          }),
        ],
        signers: [s.w.user],
      };
    },
  },
];

async function read(w: World, accounts: PublicKey[]) {
  return Promise.all(
    accounts.map(async (k) => {
      const a = await w.connection.getAccountInfo(k);
      return (
        a && `${a.owner.toBase58()} ${a.lamports} ${a.data.toString("hex")}`
      );
    }),
  );
}

describe("an account in the wrong slot", () => {
  it.each(SCENES.map((x) => x.name))(
    "moves nothing for %s",
    async (name) => {
      const scene = SCENES.find((x) => x.name === name)!;
      const s = await setup();
      const { w } = s;
      w.advance(scene.wait);
      const { ixs, signers, creates = [] } = await scene.make(s);
      const target = ixs.at(-1)!;
      const attacker = Keypair.generate();
      w.svm.airdrop(attacker.publicKey, 10_000_000_000n);
      const watched = [
        ...new Set(
          [
            ...s.watched,
            attacker.publicKey,
            ...creates,
            ...target.keys.map((k) => k.pubkey),
          ].map((k) => k.toBase58()),
        ),
      ]
        .map((k) => new PublicKey(k))
        .filter((k) => !k.equals(w.bank.publicKey));
      const moved: string[] = [];
      let tried = 0;
      for (const [slot, meta] of target.keys.entries()) {
        if (scene.open?.includes(slot)) continue;
        for (const decoy of [...s.decoys, attacker.publicKey]) {
          if (decoy.equals(meta.pubkey)) continue;
          if (meta.isSigner && !decoy.equals(attacker.publicKey)) continue;
          const keys = target.keys.map((k) => ({ ...k }));
          keys[slot]!.pubkey = decoy;
          const swapped = new TransactionInstruction({
            programId: target.programId,
            keys,
            data: target.data,
          });
          const who = meta.isSigner
            ? signers.map((x) =>
                x.publicKey.equals(meta.pubkey) ? attacker : x,
              )
            : signers;
          const before = await read(w, watched);
          tried++;
          await w.client
            .send(
              [...ixs.slice(0, -1), swapped],
              [...new Set([w.bank, ...who])],
            )
            .catch(() => undefined);
          const after = await read(w, watched);
          for (const [i, a] of after.entries())
            if (a !== before[i])
              moved.push(
                `slot ${slot} <- ${decoy.toBase58().slice(0, 6)} changed ${watched[i]!.toBase58().slice(0, 6)}`,
              );
        }
      }
      expect(tried, name).toBeGreaterThan(0);
      expect(moved, name).toEqual([]);
      // The instruction itself works in this state, so the refusals above are about the swap.
      await w.client.send(ixs, [...new Set([w.bank, ...signers])]);
    },
    120_000,
  );
});
