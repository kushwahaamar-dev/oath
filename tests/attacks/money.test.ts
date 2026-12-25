import { derivePurse, domainLeaf, purseSeed, usdc } from "@oath-protocol/sdk";
import {
  createApproveInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  ACCOUNT_SIZE,
  createCloseAccountInstruction,
  createInitializeAccount3Instruction,
  TOKEN_PROGRAM_ID,
  createMint,
  createSyncNativeInstruction,
  getAssociatedTokenAddressSync,
  NATIVE_MINT,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Keypair,
  type PublicKey,
  SystemProgram,
} from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";

import { HOUR, refuses, World } from "../program/world.js";

let w: World;
beforeEach(async () => {
  w = await World.start();
});

describe("a sub-agent that hides part of its chain", () => {
  let root: PublicKey;
  let child: PublicKey;
  let grandchild: PublicKey;
  let helper: Keypair;
  let grandHelper: Keypair;

  async function hire(parent: PublicKey, from: Keypair, to: Keypair, id: bigint) {
    const { ix, oath } = await w.client.buildDelegateOathIx({
      delegator: from.publicKey,
      subAgent: to.publicKey,
      parentOath: parent,
      oathId: id,
      terms: w.terms({
        spendCap: usdc(8),
        perTxCap: usdc(2),
        expiry: w.now + HOUR,
        allowedActionTypes: ["Payment", "Delegate"],
      }),
    });
    await w.client.send([ix], [from, to]);
    return oath;
  }

  beforeEach(async () => {
    root = await w.fundedOath({ actionTypes: ["Payment", "Delegate"] });
    helper = w.wallet();
    grandHelper = w.wallet();
    child = await hire(root, w.agent, helper, 1n);
    grandchild = await hire(child, helper, grandHelper, 1n);
  });

  it("cannot pay after the root ended by leaving the root out of the chain", async () => {
    await w.client.send(
      [await w.client.buildRevokeOathIx(await w.oath(root))],
      [w.user],
    );
    const chain = await w.client.fetchChain(grandchild);
    expect(chain).toHaveLength(2);
    const purse = derivePurse(w.user.publicKey, root);
    await refuses(
      w.pay(grandchild, usdc(1), { signer: grandHelper, chain, purse }),
      "ParentOathInactive",
    );
    // The chain stops at the child: that oath is not the root the user approved.
    await refuses(
      w.pay(grandchild, usdc(1), {
        signer: grandHelper,
        purse,
        chain: chain.slice(0, 1),
      }),
      "WrongPurseOwner",
    );
    expect(await w.dollars(w.shop)).toBe(0n);
  });

  it("cannot pay at all with no chain, even while everything is active", async () => {
    await refuses(
      w.pay(grandchild, usdc(1), {
        signer: grandHelper,
        chain: [],
        purse: derivePurse(w.user.publicKey, root),
      }),
      "WrongPurseOwner",
    );
  });
});

describe("accounts that do not belong together", () => {
  it("a purse and a recipient of different tokens are refused", async () => {
    const oath = await w.fundedOath();
    const other = await createMint(
      w.connection,
      w.bank,
      w.bank.publicKey,
      null,
      6,
    );
    await w.giveDollars(w.bank, other, w.shop, usdc(1));
    await refuses(w.pay(oath, usdc(1), { mint: other }), "ConstraintTokenMint");

    // A recipient account of another token, next to the right purse and mint.
    const ix = await w.payIx(oath, usdc(1));
    ix.keys[4]!.pubkey = getAssociatedTokenAddressSync(other, w.shop, true);
    await refuses(w.client.send([ix], [w.bank, w.agent]), "ConstraintTokenMint");
    expect(await w.dollars(w.shop)).toBe(0n);
  });

  it("a recipient account that is the user's own purse moves nothing", async () => {
    // The user listed themselves, and approved the oath on their own wallet's
    // account. Paying "the user" from that account to itself is a no-op for
    // the token program but still counts against the oath's budget.
    const oath = await w.createOath({ recipients: [w.user.publicKey] });
    const wallet = getAssociatedTokenAddressSync(w.usd, w.user.publicKey, true);
    await w.client.send(
      [createApproveInstruction(wallet, oath, w.user.publicKey, usdc(50))],
      [w.user],
    );
    const before = await w.dollars(w.user.publicKey);
    await w.pay(oath, usdc(5), {
      purse: wallet,
      recipient: w.user.publicKey,
    });
    expect(await w.dollars(w.user.publicKey)).toBe(before);
    expect((await w.oath(oath)).spent).toBe(usdc(5));
  });

  it("a purse that holds native SOL pays like any other and can be closed", async () => {
    const nativeMint = Buffer.alloc(82);
    nativeMint.writeUInt32LE(0, 0);
    nativeMint[44] = 9;
    nativeMint[45] = 1;
    w.svm.setAccount(NATIVE_MINT, {
      lamports: 1_461_600,
      data: nativeMint,
      owner: TOKEN_PROGRAM_ID,
      executable: false,
    });
    const oath = await w.createOath();
    const address = derivePurse(w.user.publicKey, oath);
    const rent = await w.connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
    const sol = 5_000_000_000n;
    await w.client.send(
      [
        SystemProgram.transfer({
          fromPubkey: w.user.publicKey,
          toPubkey: address,
          lamports: rent + Number(sol),
        }),
        SystemProgram.allocate({
          accountPubkey: address,
          basePubkey: w.user.publicKey,
          seed: purseSeed(oath),
          space: ACCOUNT_SIZE,
          programId: TOKEN_PROGRAM_ID,
        }),
        createInitializeAccount3Instruction(address, NATIVE_MINT, w.user.publicKey),
        createSyncNativeInstruction(address),
        createApproveInstruction(address, oath, w.user.publicKey, sol),
      ],
      [w.user],
    );
    const shopSol = getAssociatedTokenAddressSync(NATIVE_MINT, w.shop, true);
    await w.client.send(
      [
        createAssociatedTokenAccountIdempotentInstruction(
          w.bank.publicKey,
          shopSol,
          w.shop,
          NATIVE_MINT,
        ),
      ],
      [w.bank],
    );
    const shopBefore = await w.connection.getBalance(shopSol);
    const pay = await w.payIx(oath, 3_000_000_000n, {
      purse: address,
      mint: NATIVE_MINT,
    });
    // The recipient may exceed the $5 cap of the default terms, so use a new one.
    expect(pay).toBeDefined();
    await refuses(
      w.client.send([pay], [w.bank, w.agent]),
      "PerTxCapExceeded",
    );
    const small = await w.payIx(oath, usdc(5), { purse: address, mint: NATIVE_MINT });
    await w.client.send([small], [w.bank, w.agent]);
    expect((await w.connection.getBalance(shopSol)) - shopBefore).toBe(5_000_000);
    const userBefore = await w.connection.getBalance(w.user.publicKey);
    await w.client.send(
      [createCloseAccountInstruction(address, w.user.publicKey, w.user.publicKey)],
      [w.user],
    );
    const back = (await w.connection.getBalance(w.user.publicKey)) - userBefore;
    const fee = 5000;
    expect(back + fee).toBe(rent + Number(sol) - 5_000_000);
  });
});

describe("the work one payment asks of the chain", () => {
  it("fits in the 150,000 units the SDK asks for, at the largest allowed settings", async () => {
    // Sixteen recipients with the shop last, every action type, a website
    // list that needs a 16 step proof, and three levels of sub-agents.
    const recipients = [
      ...Array.from({ length: 15 }, () => Keypair.generate().publicKey),
      w.shop,
    ];
    const proof = Array.from({ length: 16 }, (_, i) =>
      new Uint8Array(32).fill(i + 1),
    );
    const { createHash } = await import("node:crypto");
    let node = Buffer.from(domainLeaf("shop.example"));
    for (const sibling of proof) {
      const pair =
        Buffer.compare(node, sibling) <= 0
          ? [node, Buffer.from(sibling)]
          : [Buffer.from(sibling), node];
      node = createHash("sha256").update(Buffer.concat(pair)).digest();
    }
    const everything = [
      "Payment",
      "DataRead",
      "ApiCall",
      "TokenTransfer",
      "Signature",
      "MultimodalInput",
      "Delegate",
    ] as const;
    const root = await w.createOath({
      recipients,
      actionTypes: [...everything],
      allowedDomainsHash: Uint8Array.from(node),
    });
    await w.fund(root, usdc(20));
    const people = [w.agent, w.wallet(), w.wallet(), w.wallet()];
    let oath = root;
    for (let depth = 1; depth <= 3; depth++) {
      const { ix, oath: next } = await w.client.buildDelegateOathIx({
        delegator: people[depth - 1]!.publicKey,
        subAgent: people[depth]!.publicKey,
        parentOath: oath,
        oathId: 1n,
        terms: w.terms({
          recipients,
          actionTypes: [...everything],
          allowedDomainsHash: Uint8Array.from(node),
          spendCap: usdc(10 - depth),
          perTxCap: usdc(2),
          expiry: w.now + HOUR,
        }),
        domainsProof: [],
      });
      await w.client.send([ix], [people[depth - 1]!, people[depth]!]);
      oath = next;
    }
    const pay = await w.payIx(oath, usdc(1), {
      agent: people[3]!.publicKey,
      domain: "shop.example",
      merkleProof: proof,
    });
    const signature = await w.client.send(
      [ComputeBudgetProgram.setComputeUnitLimit({ units: 150_000 }), pay],
      [w.bank, people[3]!],
    );
    const used = Number(w.connection.result(signature)!.computeUnitsConsumed());
    console.log("compute units used by the largest payment:", used);
    expect(used).toBeLessThan(150_000);
  });
});
