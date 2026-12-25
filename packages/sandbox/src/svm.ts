import { address, getTransactionDecoder, lamports } from "@solana/kit";
import {
  type AccountInfo,
  PublicKey,
  type Transaction,
  type VersionedTransaction,
} from "@solana/web3.js";
import { type Clock, LiteSVM } from "litesvm";

const at = (key: PublicKey) => address(key.toBase58());
const decode = (tx: Transaction | VersionedTransaction) =>
  getTransactionDecoder().decode(tx.serialize());

/** LiteSVM speaking web3.js, like everything else here. */
export class Svm {
  private readonly vm = new LiteSVM();

  addProgramFromFile(program: PublicKey, path: string): void {
    this.vm.addProgramFromFile(at(program), path);
  }

  getAccount(key: PublicKey): AccountInfo<Uint8Array> | null {
    const account = this.vm.getAccount(at(key));
    if (!account.exists) return null;
    const { data, executable, lamports, programAddress } = account;
    return {
      data: Uint8Array.from(data),
      executable,
      lamports: Number(lamports),
      owner: new PublicKey(programAddress),
    };
  }

  setAccount(key: PublicKey, account: AccountInfo<Uint8Array>): void {
    this.vm.setAccount({
      address: at(key),
      data: account.data,
      executable: account.executable,
      lamports: lamports(BigInt(account.lamports)),
      programAddress: at(account.owner),
      space: BigInt(account.data.length),
    });
  }

  getBalance(key: PublicKey): bigint {
    return this.vm.getBalance(at(key)) ?? 0n;
  }

  airdrop(key: PublicKey, amount: bigint): void {
    this.vm.airdrop(at(key), lamports(amount));
  }

  minimumBalanceForRentExemption(length: bigint): bigint {
    return this.vm.minimumBalanceForRentExemption(length);
  }

  latestBlockhash(): string {
    return this.vm.latestBlockhash();
  }

  expireBlockhash(): void {
    this.vm.expireBlockhash();
  }

  getClock(): Clock {
    return this.vm.getClock();
  }

  setClock(clock: Clock): void {
    this.vm.setClock(clock);
  }

  sendTransaction(tx: Transaction | VersionedTransaction) {
    return this.vm.sendTransaction(decode(tx));
  }

  simulateTransaction(tx: Transaction | VersionedTransaction) {
    return this.vm.simulateTransaction(decode(tx));
  }
}
