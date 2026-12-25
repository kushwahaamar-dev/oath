import {
  OathClient,
  openConnection,
  usdc,
  waitForTransaction,
} from "@oath-protocol/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  PublicKey,
  TransactionMessage,
  type TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";

import { signTransaction } from "./wallet";
import type { Wallet, WalletAccount } from "@wallet-standard/base";

export interface OathFacts {
  oath: string;
  user: string;
  agent: string;
  /** Token the purse holds, when the oath has one. */
  mint: string | null;
  /** The program still lists it as active, so it can be ended. */
  active: boolean;
}

export type OwnerAction =
  | { kind: "end" }
  | { kind: "add"; dollars: string }
  | { kind: "raise"; perPayment?: string; total?: string };

/** The instructions for each thing an owner can do. The wallet pays the fee. */
export async function ownerInstructions(
  client: OathClient,
  facts: OathFacts,
  action: OwnerAction,
): Promise<TransactionInstruction[]> {
  const user = new PublicKey(facts.user);
  const oath = new PublicKey(facts.oath);
  const agent = new PublicKey(facts.agent);
  const mint = facts.mint ? new PublicKey(facts.mint) : null;

  if (action.kind === "end") {
    const close = await client.buildClosePurseIxs({ user, oath });
    const arrive = mint
      ? [
          createAssociatedTokenAccountIdempotentInstruction(
            user,
            getAssociatedTokenAddressSync(mint, user, true),
            user,
            mint,
          ),
        ]
      : [];
    return [
      ...(facts.active
        ? [await client.buildRevokeOathIx({ oathPda: oath, user, agent })]
        : []),
      ...(close.length ? [...arrive, ...close] : []),
    ];
  }
  if (action.kind === "add") {
    if (!mint) throw new Error("This oath has no purse yet");
    return client.buildFundPurseIxs({
      user,
      oath,
      mint,
      amount: usdc(action.dollars),
    });
  }
  return [
    await client.buildExtendOathIx({
      user,
      oath,
      newPerTxCap: action.perPayment ? usdc(action.perPayment) : null,
      newSpendCap: action.total ? usdc(action.total) : null,
    }),
  ];
}

/** Build, have the wallet sign, send, and wait for the chain to confirm. */
export async function runOwnerAction(
  rpcUrl: string,
  wallet: Wallet,
  account: WalletAccount,
  facts: OathFacts,
  action: OwnerAction,
): Promise<string> {
  const connection = openConnection(rpcUrl);
  const client = new OathClient({ connection });
  const ixs = await ownerInstructions(client, facts, action);
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash();
  const tx = new VersionedTransaction(
    new TransactionMessage({
      payerKey: new PublicKey(facts.user),
      recentBlockhash: blockhash,
      instructions: ixs,
    }).compileToV0Message(),
  );
  const signed = await signTransaction(wallet, account, tx.serialize());
  const signature = await connection.sendRawTransaction(signed);
  const landed = await waitForTransaction(
    connection,
    signature,
    lastValidBlockHeight,
  );
  if (!landed)
    throw new Error("The chain never took it, and now it cannot. Try again.");
  if (landed.err)
    throw new Error(`The chain refused it: ${JSON.stringify(landed.err)}`);
  return signature;
}
