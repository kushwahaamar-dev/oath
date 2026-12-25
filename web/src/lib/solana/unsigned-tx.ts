import {
  Transaction,
  type PublicKey,
  type TransactionInstruction,
} from "@solana/web3.js";

import { getConnection } from "./client";

export async function prepareUnsignedTx(
  feePayer: PublicKey,
  ix: TransactionInstruction,
): Promise<{
  unsigned_tx_b64: string;
  blockhash: string;
  last_valid_block_height: number;
}> {
  const conn = getConnection();
  const { blockhash, lastValidBlockHeight } =
    await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer, recentBlockhash: blockhash }).add(ix);

  const serialized = tx
    .serialize({ requireAllSignatures: false, verifySignatures: false })
    .toString("base64");

  return {
    unsigned_tx_b64: serialized,
    blockhash,
    last_valid_block_height: lastValidBlockHeight,
  };
}
