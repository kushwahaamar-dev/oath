import { DEFAULT_PROGRAM_ID } from "@oath-protocol/sdk";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Keypair,
  type PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";

export const MAX_SIGNATURES = 3;
export const MAX_INSTRUCTIONS = 6;
export const MAX_COMPUTE_UNITS = 400_000;
export const MAX_MICRO_LAMPORTS_PER_UNIT = 1_000;
/** Below this the fee payer cannot be trusted to pay another fee. */
export const MIN_SPONSOR_LAMPORTS = 5_000_000;

const OATH = DEFAULT_PROGRAM_ID.toBase58();
const TOKEN = TOKEN_PROGRAM_ID.toBase58();
/** The token instructions the challenge's moves use: Approve and Transfer, plain and checked. */
const TOKEN_MOVES = new Set([3, 4, 12, 13]);
const ALLOWED_PROGRAMS = new Set([
  OATH,
  TOKEN,
  ComputeBudgetProgram.programId.toBase58(),
]);
/** Enough for the oath's own accounts and nothing like a whole-account scan. */
export const MAX_LOADED_ACCOUNTS_BYTES = 64 * 1024;

export type Refusal =
  | "wrong-fee-payer"
  | "fee-payer-in-instruction"
  | "address-lookup-table"
  | "too-many-signatures"
  | "too-many-instructions"
  | "program-not-allowed"
  | "agent-must-sign"
  | "malformed"
  | "compute-budget";

export const REFUSAL_TEXT: Record<Refusal, string> = {
  "wrong-fee-payer": "The first account must be this site's fee payer.",
  "fee-payer-in-instruction":
    "The fee payer's address may not appear in any instruction.",
  "address-lookup-table": "Address lookup tables are not accepted.",
  "too-many-signatures": `At most ${MAX_SIGNATURES} signatures, the fee payer's included.`,
  "too-many-instructions": `At most ${MAX_INSTRUCTIONS} instructions.`,
  "program-not-allowed":
    "Only Oath instructions, token approve and transfer instructions, and compute budget instructions are accepted.",
  "agent-must-sign": "The challenge agent's key must be one of the signers.",
  malformed: "The transaction refers to accounts it does not list.",
  "compute-budget": `Ask for at most ${MAX_COMPUTE_UNITS} compute units and ${MAX_MICRO_LAMPORTS_PER_UNIT} micro-lamports per unit.`,
};

/** Why the fee payer would not sign this transaction, or null if it would. */
export function refusalFor(
  tx: VersionedTransaction,
  feePayer: PublicKey,
  agent: PublicKey,
): Refusal | null {
  const { message } = tx;
  const keys = message.staticAccountKeys;
  if (!keys[0]?.equals(feePayer)) return "wrong-fee-payer";
  if (message.version !== "legacy" && message.addressTableLookups.length > 0) {
    return "address-lookup-table";
  }
  if (message.header.numRequiredSignatures > MAX_SIGNATURES) {
    return "too-many-signatures";
  }
  if (message.compiledInstructions.length > MAX_INSTRUCTIONS) {
    return "too-many-instructions";
  }
  const signers = keys.slice(0, message.header.numRequiredSignatures);
  if (!signers.some((key) => key.equals(agent))) return "agent-must-sign";
  for (const ix of message.compiledInstructions) {
    const program = keys[ix.programIdIndex];
    if (!program || ix.accountKeyIndexes.some((i) => i >= keys.length)) {
      return "malformed";
    }
    if (ix.programIdIndex === 0 || ix.accountKeyIndexes.includes(0)) {
      return "fee-payer-in-instruction";
    }
    const id = program.toBase58();
    if (!ALLOWED_PROGRAMS.has(id)) return "program-not-allowed";
    if (id === TOKEN && !TOKEN_MOVES.has(ix.data[0] ?? -1)) {
      return "program-not-allowed";
    }
  }
  return computeBudgetRefusal(tx);
}

/** `setComputeUnitLimit` is tag 2 with a u32; `setComputeUnitPrice` is tag 3 with a u64. */
function computeBudgetRefusal(tx: VersionedTransaction): Refusal | null {
  const keys = tx.message.staticAccountKeys;
  const seen = new Set<number>();
  for (const ix of tx.message.compiledInstructions) {
    if (!keys[ix.programIdIndex]!.equals(ComputeBudgetProgram.programId))
      continue;
    const data = Buffer.from(ix.data);
    const tag = data[0]!;
    if (seen.has(tag)) return "compute-budget";
    seen.add(tag);
    if (
      tag === 2 &&
      data.length === 5 &&
      data.readUInt32LE(1) <= MAX_COMPUTE_UNITS
    )
      continue;
    if (
      tag === 3 &&
      data.length === 9 &&
      data.readBigUInt64LE(1) <= BigInt(MAX_MICRO_LAMPORTS_PER_UNIT)
    ) {
      continue;
    }
    if (
      tag === 4 &&
      data.length === 5 &&
      data.readUInt32LE(1) <= MAX_LOADED_ACCOUNTS_BYTES
    ) {
      continue;
    }
    return "compute-budget";
  }
  return null;
}

export function readTransaction(base64: unknown): VersionedTransaction | null {
  if (typeof base64 !== "string" || base64.length > 4000) return null;
  try {
    return VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
  } catch {
    return null;
  }
}

/** A secret key as a JSON array of bytes or as base58. */
export function parseKeypair(secret: string): Keypair {
  const text = secret.trim();
  return Keypair.fromSecretKey(
    text.startsWith("[")
      ? Uint8Array.from(JSON.parse(text) as number[])
      : bs58.decode(text),
  );
}
