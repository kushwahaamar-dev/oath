import {
  ComputeBudgetProgram,
  type Connection,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

import { type Attempt, readAttempt } from "./attempts";
import type { Built } from "./moves";

export type Failure =
  | { kind: "fee-payer-empty"; feePayer: string }
  | { kind: "rate-limited"; seconds: number }
  | { kind: "sponsor-refused"; message: string }
  | { kind: "unreachable" }
  | { kind: "not-sent"; message: string }
  | { kind: "not-confirmed"; signature: string };

export class MoveFailed extends Error {
  constructor(readonly failure: Failure) {
    super(failure.kind);
  }
}

export interface Rig {
  connection: Connection;
  feePayer: string;
  /** Posts a transaction to the site's sponsor endpoint. */
  sponsor: (transaction: string) => Promise<Response>;
  /** Names for addresses, so the answer can say "the shop". */
  names: Record<string, string>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sign with the agent, let the site's fee payer add its signature, send
 * without a preflight check so a refusal lands on the chain, and read back
 * what the chain recorded.
 */
export async function runMove(rig: Rig, built: Built): Promise<Attempt> {
  const { connection } = rig;
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash();
  const tx = new VersionedTransaction(
    new TransactionMessage({
      payerKey: new PublicKey(rig.feePayer),
      recentBlockhash: blockhash,
      instructions: [
        ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }),
        ...built.ixs,
      ],
    }).compileToV0Message(),
  );
  tx.sign(built.signers);

  const answer = await rig
    .sponsor(Buffer.from(tx.serialize()).toString("base64"))
    .catch(() => null);
  if (!answer) throw new MoveFailed({ kind: "unreachable" });
  const body = (await answer.json().catch(() => ({}))) as {
    transaction?: string;
    error?: string;
    message?: string;
    feePayer?: string;
    retryAfterSeconds?: number;
  };
  if (!answer.ok || !body.transaction) {
    if (body.error === "fee-payer-empty") {
      throw new MoveFailed({
        kind: "fee-payer-empty",
        feePayer: body.feePayer ?? rig.feePayer,
      });
    }
    if (body.error === "rate-limited") {
      throw new MoveFailed({
        kind: "rate-limited",
        seconds: body.retryAfterSeconds ?? 30,
      });
    }
    if (answer.status === 422) {
      throw new MoveFailed({
        kind: "sponsor-refused",
        message: body.message ?? "refused",
      });
    }
    throw new MoveFailed({ kind: "unreachable" });
  }

  const signature = await connection
    .sendRawTransaction(Buffer.from(body.transaction, "base64"), {
      skipPreflight: true,
    })
    .catch(() => null);
  if (!signature) throw new MoveFailed({ kind: "unreachable" });

  for (let tries = 0; tries < 40; tries++) {
    const { value } = await connection.getSignatureStatuses([signature]);
    if (value[0]?.confirmationStatus) {
      const landed = await readBack(connection, signature, rig.names);
      if (landed) return landed;
    }
    if (
      tries % 8 === 7 &&
      (await connection.getBlockHeight()) > lastValidBlockHeight
    )
      break;
    await sleep(500);
  }
  throw new MoveFailed({ kind: "not-confirmed", signature });
}

export async function readBack(
  connection: Connection,
  signature: string,
  names: Record<string, string>,
): Promise<Attempt | null> {
  for (let i = 0; i < 6; i++) {
    const tx = await connection.getTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: "confirmed",
    });
    if (tx) return readAttempt(tx, names);
    await sleep(400);
  }
  return null;
}
