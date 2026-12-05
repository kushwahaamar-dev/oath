import { PublicKey } from "@solana/web3.js";

import {
  AGENT_SEED,
  CONFIG_SEED,
  DEFAULT_PROGRAM_ID,
  DELEGATION_SEED,
  OATH_SEED,
  RECEIPT_SEED,
  VAULT_SEED,
} from "./constants.js";

function u64LeBuffer(value: bigint): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(value, 0);
  return buf;
}

export function deriveOathPda(
  user: PublicKey,
  agent: PublicKey,
  oathId: bigint,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [OATH_SEED, user.toBuffer(), agent.toBuffer(), u64LeBuffer(oathId)],
    programId,
  );
}

export function deriveVaultPda(
  oathPda: PublicKey,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [VAULT_SEED, oathPda.toBuffer()],
    programId,
  );
}

export function deriveOathPdas(
  user: PublicKey,
  agent: PublicKey,
  oathId: bigint,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): { oath: PublicKey; oathBump: number; vault: PublicKey; vaultBump: number } {
  const [oath, oathBump] = deriveOathPda(user, agent, oathId, programId);
  const [vault, vaultBump] = deriveVaultPda(oath, programId);
  return { oath, oathBump, vault, vaultBump };
}

export function deriveConfigPda(
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([CONFIG_SEED], programId);
}

export function deriveAgentProfilePda(
  agent: PublicKey,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [AGENT_SEED, agent.toBuffer()],
    programId,
  );
}

export function deriveDelegationLinkPda(
  childOath: PublicKey,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [DELEGATION_SEED, childOath.toBuffer()],
    programId,
  );
}

export function deriveActionReceiptPda(
  oathPda: PublicKey,
  seq: number,
  programId: PublicKey = DEFAULT_PROGRAM_ID,
): [PublicKey, number] {
  const seqBuf = Buffer.alloc(4);
  seqBuf.writeUInt32LE(seq, 0);
  return PublicKey.findProgramAddressSync(
    [RECEIPT_SEED, oathPda.toBuffer(), seqBuf],
    programId,
  );
}
