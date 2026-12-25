import { type PurseView, usdc } from "@oath-protocol/sdk";
import { createMintToInstruction } from "@solana/spl-token";
import {
  type Connection,
  type Keypair,
  type PublicKey,
  Transaction,
} from "@solana/web3.js";

const FULL = usdc(10_000);
const LOW = usdc(5_000);

/**
 * The published key may pay the shop as often as it likes, so a bored script
 * can empty the purse without breaking a rule. `printer` is the only key that
 * can make more of the challenge's test dollars, and that is all it can do: it
 * has no say over the purse or the oath. Returns the amount it added.
 */
export async function refillPurse(
  connection: Connection,
  printer: Keypair,
  mint: PublicKey,
  purse: Pick<PurseView, "address" | "balance" | "mint">,
): Promise<bigint> {
  if (purse.balance >= LOW || !purse.mint.equals(mint)) return 0n;
  const missing = FULL - purse.balance;
  const tx = new Transaction({
    feePayer: printer.publicKey,
    recentBlockhash: (await connection.getLatestBlockhash()).blockhash,
  }).add(
    createMintToInstruction(mint, purse.address, printer.publicKey, missing),
  );
  tx.sign(printer);
  await connection.sendRawTransaction(tx.serialize());
  return missing;
}
