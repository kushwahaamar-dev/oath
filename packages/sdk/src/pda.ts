import { sha256 } from "@noble/hashes/sha2";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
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

/** Browsers' Buffer polyfill has no `writeBigUInt64LE`, so write the bytes by hand. */
function u64LeBuffer(value: bigint): Buffer {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return Buffer.from(bytes);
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

/** The seed that ties a purse's address to its oath. */
export function purseSeed(oath: PublicKey): string {
  return oath.toBase58().slice(0, 32);
}

/**
 * Where an oath's purse lives: a token account that `user` owns, at an address
 * anyone can work out from the user and the oath.
 */
export function derivePurse(user: PublicKey, oath: PublicKey): PublicKey {
  return new PublicKey(
    sha256(
      Buffer.concat([
        user.toBuffer(),
        Buffer.from(purseSeed(oath)),
        TOKEN_PROGRAM_ID.toBuffer(),
      ]),
    ),
  );
}
