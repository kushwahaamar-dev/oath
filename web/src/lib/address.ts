import { PublicKey } from "@solana/web3.js";

/** True for a Solana address written the one way it can be. */
export function isAddress(text: string): boolean {
  try {
    return new PublicKey(text).toBase58() === text;
  } catch {
    return false;
  }
}
