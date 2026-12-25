import {
  Ed25519Program,
  type PublicKey,
  type TransactionInstruction,
} from "@solana/web3.js";

import { SLASH_DOMAIN } from "./constants.js";

export interface SlashRuling {
  /** The config's `initializedAt`, because another cluster can have an oath with the same address. */
  initializedAt: number;
  oath: PublicKey;
  /** Lamports of stake awarded to the user. The rest returns to the agent. */
  amount: bigint;
  /** SHA-256 of the evidence the judge ruled on. */
  evidenceHash: Uint8Array;
}

/**
 * The exact bytes the judge signs, numbers in little endian:
 * `"oath:slash:v2" || initialized_at (i64) || oath || amount (u64) ||
 * evidence_hash`.
 */
export function buildSlashMessage(ruling: SlashRuling): Buffer {
  if (ruling.evidenceHash.length !== 32) {
    throw new Error(
      `evidenceHash must be 32 bytes, got ${ruling.evidenceHash.length}`,
    );
  }
  const initializedAt = Buffer.alloc(8);
  initializedAt.writeBigInt64LE(BigInt(ruling.initializedAt));
  const amount = Buffer.alloc(8);
  amount.writeBigUInt64LE(ruling.amount);
  return Buffer.concat([
    SLASH_DOMAIN,
    initializedAt,
    ruling.oath.toBuffer(),
    amount,
    ruling.evidenceHash,
  ]);
}

/** The signature check that must be instruction 0 of every slash transaction. */
export function buildSlashSignatureIx(
  ruling: SlashRuling,
  signed:
    | { judge: PublicKey; signature: Uint8Array }
    | { judgeSecretKey: Uint8Array },
): TransactionInstruction {
  const message = buildSlashMessage(ruling);
  return "judgeSecretKey" in signed
    ? Ed25519Program.createInstructionWithPrivateKey({
        privateKey: signed.judgeSecretKey,
        message,
      })
    : Ed25519Program.createInstructionWithPublicKey({
        publicKey: signed.judge.toBytes(),
        message,
        signature: signed.signature,
      });
}
