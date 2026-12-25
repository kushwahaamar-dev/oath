import {
  decodeInstruction,
  isTransferCheckedInstruction,
  TOKEN_PROGRAM_ID,
  unpackAccount,
  unpackMint,
} from "@solana/spl-token";
import {
  type AccountInfo,
  type Commitment,
  Connection,
  type GetProgramAccountsFilter,
  type ParsedInnerInstruction,
  type ParsedTransactionWithMeta,
  PublicKey,
  SendTransactionError,
  type Signer,
  Transaction,
  TransactionInstruction,
  type TransactionSignature,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import {
  FailedTransactionMetadata,
  type InnerInstruction,
  type TransactionMetadata,
} from "litesvm";

import type { Svm } from "./svm.js";

const context = { slot: 0 };
type Result = ReturnType<Svm["sendTransaction"]>;

function tokenAmount(amount: bigint, decimals: number) {
  const uiAmount = Number(amount) / 10 ** decimals;
  return {
    amount: amount.toString(),
    decimals,
    uiAmount,
    uiAmountString: `${uiAmount}`,
  };
}

/** One instruction as a node reports it with `jsonParsed`: token transfers in words. */
function parseInstruction(
  ix: ReturnType<InnerInstruction["instruction"]>,
  keys: PublicKey[],
): ParsedInnerInstruction["instructions"][number] {
  const programId = keys[ix.programIdIndex()]!;
  const accounts = [...ix.accounts()].map((i) => keys[i]!);
  const data = Buffer.from(ix.data());
  if (programId.equals(TOKEN_PROGRAM_ID)) {
    const token = decodeInstruction(
      new TransactionInstruction({
        programId,
        keys: accounts.map((pubkey) => ({
          pubkey,
          isSigner: false,
          isWritable: false,
        })),
        data,
      }),
    );
    if (isTransferCheckedInstruction(token)) {
      const { source, mint, destination, owner } = token.keys;
      const { amount, decimals } = token.data;
      return {
        program: "spl-token",
        programId,
        parsed: {
          type: "transferChecked",
          info: {
            source: source.pubkey.toBase58(),
            mint: mint.pubkey.toBase58(),
            destination: destination.pubkey.toBase58(),
            authority: owner.pubkey.toBase58(),
            tokenAmount: tokenAmount(amount, decimals),
          },
        },
      };
    }
  }
  return { programId, accounts, data: bs58.encode(data) };
}

/**
 * A web3.js `Connection` that talks to a chain in this process. Nothing goes
 * over the network. It covers what the Oath SDK and Anchor use.
 */
export class SandboxConnection extends Connection {
  private readonly touched = new Map<string, PublicKey>();
  private readonly sent = new Map<
    TransactionSignature,
    { result: Result; keys: PublicKey[] }
  >();

  constructor(private readonly svm: Svm) {
    super("http://sandbox.invalid", "confirmed");
  }

  /** Try a signed transaction without keeping its effects. Throws if it fails. */
  simulate(tx: VersionedTransaction): TransactionMetadata {
    const result = this.svm.simulateTransaction(tx);
    if (result instanceof FailedTransactionMetadata) {
      throw new Error(`${result.err()}\n${result.meta().logs().join("\n")}`);
    }
    return result.meta();
  }

  /** The outcome of a transaction, with its logs and compute units. */
  result(signature: TransactionSignature): Result | undefined {
    return this.sent.get(signature)?.result;
  }

  override getParsedTransaction = (async (signature: TransactionSignature) => {
    const entry = this.sent.get(signature);
    if (!entry) return null;
    const { result, keys } = entry;
    const failed = result instanceof FailedTransactionMetadata;
    const meta = failed ? result.meta() : result;
    return {
      slot: 0,
      blockTime: Number(this.svm.getClock().unixTimestamp),
      transaction: {
        signatures: [signature],
        message: {
          accountKeys: keys.map((pubkey) => ({
            pubkey,
            signer: false,
            writable: false,
          })),
          instructions: [],
          recentBlockhash: "",
        },
      },
      meta: {
        err: failed ? result.err().toString() : null,
        fee: 0,
        preBalances: [],
        postBalances: [],
        logMessages: meta.logs(),
        computeUnitsConsumed: Number(meta.computeUnitsConsumed()),
        innerInstructions: meta.innerInstructions().map((group, index) => ({
          index,
          instructions: group.map((inner) =>
            parseInstruction(inner.instruction(), keys),
          ),
        })),
      },
    } satisfies ParsedTransactionWithMeta;
  }) as Connection["getParsedTransaction"];

  override async getAccountInfo(
    key: PublicKey,
  ): Promise<AccountInfo<Buffer> | null> {
    const account = this.svm.getAccount(key);
    return account && { ...account, data: Buffer.from(account.data) };
  }

  override async getAccountInfoAndContext(key: PublicKey) {
    return { context, value: await this.getAccountInfo(key) };
  }

  override async getMultipleAccountsInfo(keys: PublicKey[]) {
    return Promise.all(keys.map((key) => this.getAccountInfo(key)));
  }

  override async getMultipleAccountsInfoAndContext(keys: PublicKey[]) {
    return { context, value: await this.getMultipleAccountsInfo(keys) };
  }

  override getProgramAccounts = (async (
    programId: PublicKey,
    config?: Commitment | { filters?: GetProgramAccountsFilter[] },
  ) => {
    const filters = (typeof config === "object" && config.filters) || [];
    const rows = [];
    for (const pubkey of this.touched.values()) {
      const account = await this.getAccountInfo(pubkey);
      if (!account?.owner.equals(programId)) continue;
      const matches = filters.every((f) => {
        if ("dataSize" in f) return account.data.length === f.dataSize;
        const wanted = Buffer.from(
          f.memcmp.encoding === "base64"
            ? Buffer.from(f.memcmp.bytes, "base64")
            : bs58.decode(f.memcmp.bytes),
        );
        const { offset } = f.memcmp;
        return account.data
          .subarray(offset, offset + wanted.length)
          .equals(wanted);
      });
      if (matches) rows.push({ pubkey, account });
    }
    return rows;
  }) as unknown as Connection["getProgramAccounts"];

  override async getGenesisHash(): Promise<string> {
    return "sandbox";
  }

  override async getBalance(key: PublicKey): Promise<number> {
    return Number(this.svm.getBalance(key));
  }

  override async getMinimumBalanceForRentExemption(
    length: number,
  ): Promise<number> {
    return Number(this.svm.minimumBalanceForRentExemption(BigInt(length)));
  }

  override async getTokenSupply(mint: PublicKey) {
    const { supply, decimals } = unpackMint(
      mint,
      await this.getAccountInfo(mint),
    );
    return { context, value: tokenAmount(supply, decimals) };
  }

  override async getTokenAccountBalance(address: PublicKey) {
    const account = unpackAccount(address, await this.getAccountInfo(address));
    const { value } = await this.getTokenSupply(account.mint);
    return { context, value: tokenAmount(account.amount, value.decimals) };
  }

  override async getLatestBlockhash() {
    return {
      blockhash: this.svm.latestBlockhash(),
      lastValidBlockHeight: 2 ** 40,
    };
  }

  override sendTransaction = (async (
    tx: Transaction | VersionedTransaction,
    signers: Signer[] = [],
  ) => {
    if (tx instanceof Transaction) {
      tx.recentBlockhash = this.svm.latestBlockhash();
      tx.feePayer ??= signers[0]?.publicKey;
      if (signers.length) tx.sign(...signers);
    }
    return this.submit(tx);
  }) as Connection["sendTransaction"];

  override async sendRawTransaction(raw: Buffer | Uint8Array | number[]) {
    return this.submit(VersionedTransaction.deserialize(Uint8Array.from(raw)));
  }

  private submit(tx: Transaction | VersionedTransaction): TransactionSignature {
    const result = this.svm.sendTransaction(tx);
    this.svm.expireBlockhash();
    const legacy = tx instanceof Transaction;
    const signature = bs58.encode(legacy ? tx.signature! : tx.signatures[0]!);
    const keys = legacy
      ? tx.compileMessage().accountKeys
      : tx.message.staticAccountKeys;
    this.sent.set(signature, { result, keys });
    if (result instanceof FailedTransactionMetadata) {
      throw new SendTransactionError({
        action: "send",
        signature,
        transactionMessage: result.err().toString(),
        logs: result.meta().logs(),
      });
    }
    for (const key of keys) this.touched.set(key.toBase58(), key);
    return signature;
  }

  override getSignatureStatuses = (async (signatures: string[]) => ({
    context,
    value: signatures.map((signature) => {
      const result = this.result(signature);
      if (!result) return null;
      const failed = result instanceof FailedTransactionMetadata;
      return {
        slot: 0,
        confirmations: null,
        confirmationStatus: "finalized",
        err: failed ? result.err().toString() : null,
      };
    }),
  })) as Connection["getSignatureStatuses"];

  override confirmTransaction = (async (
    strategy: TransactionSignature | { signature: TransactionSignature },
  ) => {
    const signature =
      typeof strategy === "string" ? strategy : strategy.signature;
    if (!this.sent.has(signature))
      throw new Error(`Unknown transaction ${signature}`);
    return { context, value: { err: null } };
  }) as Connection["confirmTransaction"];
}
