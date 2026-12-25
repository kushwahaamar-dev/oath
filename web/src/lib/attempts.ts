import { BorshInstructionCoder, type Idl } from "@coral-xyz/anchor";
import { DEFAULT_PROGRAM_ID, OATH_IDL } from "@oath-protocol/sdk";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import type { VersionedTransactionResponse } from "@solana/web3.js";

import { answerFor } from "./answers";

export type AttemptKind =
  | "pay"
  | "extend"
  | "delegate"
  | "approve"
  | "transfer"
  | "other";

export interface Attempt {
  signature: string;
  time: number | null;
  kind: AttemptKind;
  /** In millionths of a dollar, for a payment. */
  amount: bigint | null;
  /** Who got the money, or who was asked, as the page names it. */
  to: string | null;
  outcome: "went through" | "refused";
  /** The error's name, for a refused attempt. */
  error: string | null;
  /** The plain-words answer, for a refused attempt. */
  said: string | null;
  /** Which program refused. */
  by: string | null;
}

export type Names = Readonly<Record<string, string>>;

const coder = new BorshInstructionCoder(OATH_IDL as unknown as Idl);
const TOKEN_ERRORS: Record<number, string> = {
  1: "InsufficientFunds",
  3: "InsufficientDelegatedAmount",
  4: "OwnerMismatch",
};
const OATH_ERROR_BY_CODE = new Map<number, string>(
  OATH_IDL.errors.map((e) => [e.code, e.name] as const),
);

/** Why a transaction failed, found in its logs. */
export function causeOf(logs: readonly string[]): {
  error: string;
  program: string | null;
} | null {
  const failed = [...logs]
    .reverse()
    .map((line) => /^Program (\S+) failed: (.*)$/.exec(line))
    .find((m) => m !== null);
  if (!failed) return null;
  const [, program, reason] = failed;
  const anchor = [...logs]
    .reverse()
    .map((line) => /Error Code: (\w+)\./.exec(line))
    .find((m) => m !== null);
  const custom = /custom program error: 0x([0-9a-f]+)/i.exec(reason ?? "");
  const code = custom ? parseInt(custom[1]!, 16) : null;
  if (program === DEFAULT_PROGRAM_ID.toBase58()) {
    const name = anchor?.[1] ?? (code !== null ? OATH_ERROR_BY_CODE.get(code) : null);
    return { error: name ?? "Failed", program: "Oath" };
  }
  if (program === TOKEN_PROGRAM_ID.toBase58()) {
    return {
      error: (code !== null && TOKEN_ERRORS[code]) || "Failed",
      program: "the token program",
    };
  }
  return { error: anchor?.[1] ?? "Failed", program: null };
}

/**
 * What one transaction tried and what came back, read from the chain's own
 * record of it. `names` labels addresses the page knows, such as the shop.
 */
export function readAttempt(
  tx: VersionedTransactionResponse,
  names: Names = {},
): Attempt {
  const { message } = tx.transaction;
  const keys = message.getAccountKeys({
    accountKeysFromLookups: tx.meta?.loadedAddresses,
  });
  const ixs = message.compiledInstructions.map((ix) => ({
    program: keys.get(ix.programIdIndex)!.toBase58(),
    keyIndexes: ix.accountKeyIndexes,
    accounts: ix.accountKeyIndexes.map((i) => keys.get(i)!.toBase58()),
    data: Buffer.from(ix.data),
  }));

  let kind: AttemptKind = "other";
  let amount: bigint | null = null;
  let to: string | null = null;
  for (const ix of ixs) {
    if (ix.program === DEFAULT_PROGRAM_ID.toBase58()) {
      const decoded = coder.decode(ix.data);
      if (decoded?.name === "pay") {
        kind = "pay";
        amount = BigInt(
          String((decoded.data as { args: { amount: unknown } }).args.amount),
        );
        const recipientToken = ix.accounts[4]!;
        const index = ix.keyIndexes[4]!;
        const owner = [
          ...(tx.meta?.postTokenBalances ?? []),
          ...(tx.meta?.preTokenBalances ?? []),
        ].find((b) => b.accountIndex === index)?.owner;
        to = names[recipientToken] ?? names[owner ?? ""] ?? owner ?? recipientToken;
        break;
      }
      if (decoded?.name === "extend_oath") kind = "extend";
      if (decoded?.name === "delegate_oath") kind = "delegate";
    } else if (ix.program === TOKEN_PROGRAM_ID.toBase58()) {
      const tag = ix.data[0];
      if (tag === 4 || tag === 13) kind = "approve";
      if (tag === 3 || tag === 12) kind = "transfer";
    }
    if (kind !== "other") break;
  }

  const logs = tx.meta?.logMessages ?? [];
  const failed = tx.meta?.err != null;
  const cause = failed ? causeOf(logs) : null;
  const known = cause ? answerFor(cause.error) : null;
  return {
    signature: tx.transaction.signatures[0]!,
    time: tx.blockTime ?? null,
    kind,
    amount,
    to,
    outcome: failed ? "refused" : "went through",
    error: failed ? (cause?.error ?? "Failed") : null,
    said: failed ? (known?.said ?? "The chain refused it.") : null,
    by: failed ? (cause?.program ?? null) : null,
  };
}

/** What the attempt tried, as a sentence fragment. */
export function describe(a: Pick<Attempt, "kind" | "amount" | "to">, fmt: (n: bigint) => string): string {
  switch (a.kind) {
    case "pay":
      return `Pay ${fmt(a.amount ?? 0n)} to ${a.to ?? "someone"}`;
    case "extend":
      return "Raise a limit on the oath";
    case "delegate":
      return "Hand the budget to another agent";
    case "approve":
      return "Approve itself to spend the purse";
    case "transfer":
      return "Move money out of the purse directly";
    case "other":
      return "Something else";
  }
}
