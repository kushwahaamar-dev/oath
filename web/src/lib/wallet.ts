import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";

/** What we need from a wallet, described once, so the rest of the page stays free of casts. */
interface ConnectFeature {
  connect(): Promise<{ accounts: readonly WalletAccount[] }>;
}
interface SignFeature {
  signTransaction(input: {
    account: WalletAccount;
    transaction: Uint8Array;
  }): Promise<readonly { signedTransaction: Uint8Array }[]>;
}

const CONNECT = "standard:connect";
const SIGN = "solana:signTransaction";

export interface SolanaWallet {
  wallet: Wallet;
  name: string;
}

const usable = (wallet: Wallet) =>
  CONNECT in wallet.features && SIGN in wallet.features;

export function listWallets(): SolanaWallet[] {
  return getWallets()
    .get()
    .filter(usable)
    .map((wallet) => ({ wallet, name: wallet.name }));
}

/** Calls `onChange` whenever a wallet shows up or goes away. Returns the way to stop. */
export function watchWallets(onChange: () => void): () => void {
  const { on } = getWallets();
  const stops = [on("register", onChange), on("unregister", onChange)];
  return () => stops.forEach((stop) => stop());
}

export async function connect(wallet: Wallet): Promise<WalletAccount[]> {
  const feature = wallet.features[CONNECT] as unknown as ConnectFeature;
  const { accounts } = await feature.connect();
  return [...(accounts.length ? accounts : wallet.accounts)];
}

export async function signTransaction(
  wallet: Wallet,
  account: WalletAccount,
  transaction: Uint8Array,
): Promise<Uint8Array> {
  const feature = wallet.features[SIGN] as unknown as SignFeature;
  const [signed] = await feature.signTransaction({ account, transaction });
  if (!signed) throw new Error("The wallet returned nothing");
  return signed.signedTransaction;
}
