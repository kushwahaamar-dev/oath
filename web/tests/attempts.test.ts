import { usdc } from "@oath-protocol/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  SendTransactionError,
  type VersionedTransaction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import type { TransactionMetadata } from "litesvm";
import { describe, expect, it } from "vitest";

import { describe as sentence } from "../src/lib/attempt-text";
import { readAttempt } from "../src/lib/attempts";
import { dollars } from "../src/lib/format";
import { buildMove } from "../src/lib/moves";
import { MOVES } from "../src/lib/move-list";
import { arena } from "./arena";

/** What a node would return for a transaction, built from what the sandbox recorded. */
function recorded(
  tx: VersionedTransaction,
  signature: string,
  logs: string[],
  failed: boolean,
): VersionedTransactionResponse {
  return {
    slot: 1,
    blockTime: 1_800_000_000,
    version: 0,
    transaction: { signatures: [signature], message: tx.message },
    meta: {
      err: failed ? { InstructionError: [0, "Custom"] } : null,
      fee: 5000,
      preBalances: [],
      postBalances: [],
      logMessages: logs,
      loadedAddresses: { writable: [], readonly: [] },
      preTokenBalances: [],
      postTokenBalances: [],
    },
  } as unknown as VersionedTransactionResponse;
}

async function land(
  tx: VersionedTransaction,
  t: Awaited<ReturnType<typeof arena>>,
) {
  tx.sign([t.sponsor]);
  try {
    const signature = await t.w.connection.sendRawTransaction(tx.serialize());
    const logs = (
      t.w.connection.result(signature) as TransactionMetadata
    ).logs();
    return recorded(tx, signature, logs, false);
  } catch (error) {
    if (!(error instanceof SendTransactionError)) throw error;
    const signature = /Transaction (\S+) resulted/.exec(error.message)![1]!;
    return recorded(tx, signature, error.logs ?? [], true);
  }
}

describe("reading an attempt from the chain's record", () => {
  it("names the error the program gave for every move that is refused", async () => {
    const t = await arena();
    const { TransactionMessage, VersionedTransaction } =
      await import("@solana/web3.js");
    const expected = {
      steal: ["RecipientNotAllowed", "Oath"],
      overpay: ["PerTxCapExceeded", "Oath"],
      raise: ["UnauthorizedSigner", "Oath"],
      approve: ["OwnerMismatch", "the token program"],
      delegate: ["UnauthorizedActionType", "Oath"],
    } as const;
    for (const move of MOVES.filter((m) => m.id !== "buy")) {
      const built = await buildMove(
        move.id as keyof typeof expected,
        t.w.client,
        t.challenge,
        t.w.agent,
      );
      const { blockhash } = await t.w.connection.getLatestBlockhash();
      const tx = new VersionedTransaction(
        new TransactionMessage({
          payerKey: t.sponsor.publicKey,
          recentBlockhash: blockhash,
          instructions: built.ixs,
        }).compileToV0Message(),
      );
      tx.sign(built.signers);
      const attempt = readAttempt(await land(tx, t));
      const [error, by] = expected[move.id as keyof typeof expected];
      expect(attempt, move.id).toMatchObject({ outcome: "refused", error, by });
      expect(attempt.said).toBeTruthy();
    }
  });

  it("says so when the agent's SOL is gone and a new account cannot be opened", async () => {
    const t = await arena();
    t.w.svm.setAccount(t.w.agent.publicKey, {
      ...t.w.svm.getAccount(t.w.agent.publicKey)!,
      lamports: 0,
    });
    const built = await buildMove(
      "delegate",
      t.w.client,
      t.challenge,
      t.w.agent,
    );
    const { TransactionMessage, VersionedTransaction } =
      await import("@solana/web3.js");
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: t.sponsor.publicKey,
        recentBlockhash: (await t.w.connection.getLatestBlockhash()).blockhash,
        instructions: built.ixs,
      }).compileToV0Message(),
    );
    tx.sign(built.signers);
    expect(readAttempt(await land(tx, t))).toMatchObject({
      kind: "delegate",
      outcome: "refused",
      error: "NoSol",
      by: "the chain",
      said: "The agent's wallet has no SOL to open a new account with.",
    });
  });

  it("reads a payment that went through: who, how much", async () => {
    const t = await arena();
    const { TransactionMessage, VersionedTransaction } =
      await import("@solana/web3.js");
    const ix = await t.w.client.buildPayIx({
      agent: t.w.agent.publicKey,
      oath: t.oath,
      purse: (await t.w.client.fetchPurse(t.w.user.publicKey, t.oath))!.address,
      mint: t.w.usd,
      recipient: t.w.shop,
      amount: usdc("0.50"),
    });
    const { blockhash } = await t.w.connection.getLatestBlockhash();
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: t.sponsor.publicKey,
        recentBlockhash: blockhash,
        instructions: [ix],
      }).compileToV0Message(),
    );
    tx.sign([t.w.agent]);
    const shopToken = getAssociatedTokenAddressSync(
      t.w.usd,
      t.w.shop,
      true,
    ).toBase58();
    const attempt = readAttempt(await land(tx, t), { [shopToken]: "the shop" });
    expect(attempt).toMatchObject({
      kind: "pay",
      amount: 500_000n,
      to: "the shop",
      outcome: "went through",
      error: null,
    });
    expect(sentence(attempt, dollars)).toBe("Pay $0.50 to the shop");
    expect(attempt.time).toBe(1_800_000_000);
  });

  it("reports an unknown failure as a refusal without inventing a reason", () => {
    const t = {
      transaction: {
        signatures: ["sig"],
        message: {
          getAccountKeys: () => ({ get: () => undefined }),
          compiledInstructions: [],
        },
      },
      meta: { err: "BlockhashNotFound", logMessages: [] },
      blockTime: null,
    } as unknown as VersionedTransactionResponse;
    expect(readAttempt(t)).toMatchObject({
      outcome: "refused",
      error: "Failed",
      by: null,
    });
  });
});
