import { DEFAULT_PROGRAM_ID, OathClient } from "@oath-protocol/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { Clock, LiteSVM } from "litesvm";
import { fileURLToPath } from "node:url";

import { SandboxConnection } from "./connection.js";

export * from "./shop.js";
export { SandboxConnection };

/** The compiled program that ships with this package. */
export const PROGRAM_PATH = fileURLToPath(
  new URL("../program/oath.so", import.meta.url),
);

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

/**
 * A private Solana chain in this process, running the same compiled Oath
 * program that is deployed. It has its own clock and its own test dollars.
 */
export class Sandbox {
  readonly svm: LiteSVM;
  readonly connection: SandboxConnection;
  readonly client: OathClient;

  constructor({
    now = Math.floor(Date.now() / 1000),
    programPath = PROGRAM_PATH,
  } = {}) {
    this.svm = new LiteSVM();
    this.svm.addProgramFromFile(DEFAULT_PROGRAM_ID, programPath);
    this.setTime(now);
    this.connection = new SandboxConnection(this.svm);
    this.client = new OathClient({ connection: this.connection });
  }

  get now(): number {
    return Number(this.svm.getClock().unixTimestamp);
  }

  setTime(unixSeconds: number): void {
    const c = this.svm.getClock();
    this.svm.setClock(
      new Clock(
        c.slot,
        c.epochStartTimestamp,
        c.epoch,
        c.leaderScheduleEpoch,
        BigInt(unixSeconds),
      ),
    );
  }

  advance(seconds: number): void {
    this.setTime(this.now + seconds);
  }

  wallet(sol = 10): Keypair {
    const keypair = Keypair.generate();
    if (sol > 0) {
      this.svm.airdrop(
        keypair.publicKey,
        BigInt(Math.round(sol * LAMPORTS_PER_SOL)),
      );
    }
    return keypair;
  }

  /** A new token with six decimals, like USDC. `authority` can print it. */
  async createDollars(authority: Keypair): Promise<PublicKey> {
    return createMint(this.connection, authority, authority.publicKey, null, 6);
  }

  /** Open a token account for `owner` if needed and print `amount` into it. */
  async giveDollars(
    authority: Keypair,
    mint: PublicKey,
    owner: PublicKey,
    amount: bigint,
  ): Promise<PublicKey> {
    const payer = authority.publicKey;
    const account = getAssociatedTokenAddressSync(mint, owner, true);
    await this.client.send(
      [
        createAssociatedTokenAccountIdempotentInstruction(
          payer,
          account,
          owner,
          mint,
        ),
        createMintToInstruction(mint, account, payer, amount),
      ],
      [authority],
    );
    return account;
  }

  /** Name the key that may initialize the settings, or null for a locked program. */
  setUpgradeAuthority(authority: PublicKey | null): void {
    const data = Buffer.alloc(45);
    data.writeUInt32LE(3);
    if (authority) {
      data[12] = 1;
      authority.toBuffer().copy(data, 13);
    }
    this.svm.setAccount(
      PublicKey.findProgramAddressSync(
        [DEFAULT_PROGRAM_ID.toBuffer()],
        LOADER,
      )[0],
      { data, owner: LOADER, executable: false, lamports: LAMPORTS_PER_SOL },
    );
  }
}
