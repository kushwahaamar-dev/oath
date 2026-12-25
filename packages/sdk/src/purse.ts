import {
  ACCOUNT_SIZE,
  createApproveCheckedInstruction,
  createCloseAccountInstruction,
  createInitializeAccount3Instruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  type PublicKey,
  SystemProgram,
  type TransactionInstruction,
} from "@solana/web3.js";

import { derivePurse, purseSeed } from "./pda.js";

export interface TokenInfo {
  mint: PublicKey;
  decimals: number;
}

/**
 * Create the purse, move `amount` into it from the user's wallet, and approve
 * the oath to spend up to `approve`. The user signs and stays the owner.
 */
export function openPurseIxs(params: {
  user: PublicKey;
  oath: PublicKey;
  token: TokenInfo;
  amount: bigint;
  approve: bigint;
  /** Rent for a token account, less what the address already holds. */
  missingLamports: number;
}): TransactionInstruction[] {
  const { user, oath, token } = params;
  const purse = derivePurse(user, oath);
  return [
    // `createAccountWithSeed` does the same two steps, but fails if a stranger
    // has already sent coins to the address.
    SystemProgram.transfer({
      fromPubkey: user,
      toPubkey: purse,
      lamports: params.missingLamports,
    }),
    SystemProgram.allocate({
      accountPubkey: purse,
      basePubkey: user,
      seed: purseSeed(oath),
      space: ACCOUNT_SIZE,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeAccount3Instruction(purse, token.mint, user),
    ...fundPurseIxs(params),
  ];
}

/** Add money to a purse and set what the oath may spend from it. */
export function fundPurseIxs(params: {
  user: PublicKey;
  oath: PublicKey;
  token: TokenInfo;
  amount: bigint;
  approve: bigint;
}): TransactionInstruction[] {
  const { user, oath, token, amount, approve } = params;
  const purse = derivePurse(user, oath);
  const wallet = getAssociatedTokenAddressSync(token.mint, user, true);
  const { mint, decimals } = token;
  return [
    ...(amount > 0n
      ? [
          createTransferCheckedInstruction(
            wallet,
            mint,
            purse,
            user,
            amount,
            decimals,
          ),
        ]
      : []),
    createApproveCheckedInstruction(purse, mint, oath, user, approve, decimals),
  ];
}

/** Move money from the purse back to the user's wallet. The user signs. */
export function withdrawIx(params: {
  user: PublicKey;
  oath: PublicKey;
  token: TokenInfo;
  amount: bigint;
}): TransactionInstruction {
  const { user, oath, token, amount } = params;
  const wallet = getAssociatedTokenAddressSync(token.mint, user, true);
  return createTransferCheckedInstruction(
    derivePurse(user, oath),
    token.mint,
    wallet,
    user,
    amount,
    token.decimals,
  );
}

/**
 * Take everything back and close the purse. These are plain token
 * instructions, so they work even if the Oath program does not.
 */
export function closePurseIxs(params: {
  user: PublicKey;
  oath: PublicKey;
  token: TokenInfo;
  balance: bigint;
}): TransactionInstruction[] {
  const { user, oath, balance } = params;
  return [
    ...(balance > 0n ? [withdrawIx({ ...params, amount: balance })] : []),
    createCloseAccountInstruction(derivePurse(user, oath), user, user),
  ];
}
