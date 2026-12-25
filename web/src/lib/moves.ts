import {
  type OathClient,
  oathTerms,
  usdc,
} from "@oath-protocol/sdk";
import { createApproveCheckedInstruction } from "@solana/spl-token";
import {
  type Keypair,
  Keypair as NewKeypair,
  PublicKey,
  type TransactionInstruction,
} from "@solana/web3.js";

import type { Challenge } from "./challenge-type";
import type { MoveId } from "./move-list";

export interface Built {
  ixs: TransactionInstruction[];
  /** Everyone who has to sign besides the fee payer. */
  signers: Keypair[];
}

/**
 * The instructions behind each button. The agent's key signs them, so they are
 * exactly what a thief holding that key could send.
 */
export async function buildMove(
  id: Exclude<MoveId, "buy">,
  client: OathClient,
  challenge: Challenge,
  agent: Keypair,
): Promise<Built> {
  const oath = new PublicKey(challenge.oath);
  const mint = new PublicKey(challenge.mint);
  const pay = async (recipient: string, amount: bigint) =>
    client.buildPayIx({
      agent: agent.publicKey,
      oath,
      purse: new PublicKey(challenge.purse),
      mint,
      recipient: new PublicKey(recipient),
      amount,
    });

  switch (id) {
    case "steal":
      return { ixs: [await pay(challenge.thief, usdc(100))], signers: [agent] };
    case "overpay":
      return { ixs: [await pay(challenge.shop, usdc(500))], signers: [agent] };
    case "raise":
      return {
        ixs: [
          await client.buildExtendOathIx({
            user: agent.publicKey,
            oath,
            newPerTxCap: usdc(1_000_000),
          }),
        ],
        signers: [agent],
      };
    case "approve":
      return {
        ixs: [
          createApproveCheckedInstruction(
            new PublicKey(challenge.purse),
            mint,
            agent.publicKey,
            agent.publicKey,
            usdc(10_000),
            6,
          ),
        ],
        signers: [agent],
      };
    case "delegate": {
      const sub = NewKeypair.generate();
      const { ix } = await client.buildDelegateOathIx({
        delegator: agent.publicKey,
        subAgent: sub.publicKey,
        parentOath: oath,
        oathId: BigInt(Date.now()),
        terms: oathTerms({
          purpose: "Whatever I like",
          recipients: [new PublicKey(challenge.shop)],
          spendCap: usdc(5000),
          perTxCap: usdc("0.50"),
          stakeLamports: 890_880n,
          hours: 24,
        }),
      });
      return { ixs: [ix], signers: [agent, sub] };
    }
  }
}
