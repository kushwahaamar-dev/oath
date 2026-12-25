import {
  Ed25519Program,
  type PublicKey,
  type TransactionInstruction,
} from "@solana/web3.js";

import { SLASH_DOMAIN } from "./constants.js";

export interface SlashRuling {
  oath: PublicKey;
  /** Lamports of stake awarded to the user. The rest returns to the agent. */
  amount: bigint;
  /** SHA-256 of the evidence the judge ruled on. */
  evidenceHash: Uint8Array;
}

/**
 * The exact bytes the judge signs:
 * `"oath:slash:v1" || oath || amount (u64 LE) || evidence_hash`.
 */
export function buildSlashMessage(ruling: SlashRuling): Buffer {
  if (ruling.evidenceHash.length !== 32) {
    throw new Error(
      `evidenceHash must be 32 bytes, got ${ruling.evidenceHash.length}`,
    );
  }
  const amount = Buffer.alloc(8);
  amount.writeBigUInt64LE(ruling.amount);
  return Buffer.concat([
    SLASH_DOMAIN,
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
