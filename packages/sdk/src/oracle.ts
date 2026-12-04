import {
  Ed25519Program,
  PublicKey,
  type TransactionInstruction,
} from "@solana/web3.js";

/**
 * Canonical 96-byte slash attestation message: `oath_pda (32) || violation_tx_sig (64)`.
 */
export function buildSlashMessage(
  oathPda: PublicKey,
  violationTxSig: Uint8Array,
): Buffer {
  if (violationTxSig.length !== 64) {
    throw new Error(
      `violationTxSig must be 64 bytes, got ${violationTxSig.length}`,
    );
  }
  return Buffer.concat([oathPda.toBuffer(), Buffer.from(violationTxSig)]);
}

/**
 * Build the Solana Ed25519 precompile instruction expected at index 0 of
 * every `slash` transaction.
 */
export function buildEd25519AttestationIx(params: {
  oraclePrivateKey: Uint8Array;
  oathPda: PublicKey;
  violationTxSig: Uint8Array;
}): TransactionInstruction {
  return Ed25519Program.createInstructionWithPrivateKey({
    privateKey: params.oraclePrivateKey,
    message: buildSlashMessage(params.oathPda, params.violationTxSig),
  });
}
