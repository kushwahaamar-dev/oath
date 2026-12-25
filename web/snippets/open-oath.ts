import { OathClient, oathTerms, usdc } from "@oath-protocol/sdk";
import type { Connection, Keypair, PublicKey } from "@solana/web3.js";

/** The owner makes an oath for an agent and puts $20 in its purse. */
export async function openOath(
  connection: Connection,
  owner: Keypair,
  agent: Keypair,
  mint: PublicKey,
  shop: PublicKey,
): Promise<PublicKey> {
  const client = new OathClient({ connection });

  const { ix, oath } = await client.buildCreateOathIx({
    user: owner.publicKey,
    agent: agent.publicKey,
    oathId: 1n,
    terms: oathTerms({
      purpose: "Buy market data",
      recipients: [shop],
      spendCap: usdc(20), // in total
      perTxCap: usdc(5), // each time
      stakeLamports: 10_000_000n, // the agent's deposit
      hours: 24,
    }),
  });
  // The owner and the agent both sign: the agent posts the deposit.
  await client.send([ix], [owner, agent]);

  // The purse stays the owner's own token account. This approves the oath to
  // spend from it, up to what is put in.
  await client.send(
    await client.buildFundPurseIxs({
      user: owner.publicKey,
      oath,
      mint,
      amount: usdc(20),
    }),
    [owner],
  );
  return oath;
}
