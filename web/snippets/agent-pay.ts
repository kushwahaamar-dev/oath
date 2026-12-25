import { OathClient, usdc } from "@oath-protocol/sdk";
import type { Connection, Keypair, PublicKey } from "@solana/web3.js";

/**
 * The agent pays $2.50 to a listed shop. Only the agent signs the payment.
 * `feePayer` pays the network fee, so the agent's own wallet can be empty.
 */
export async function pay(
  connection: Connection,
  agent: Keypair,
  feePayer: Keypair,
  oath: PublicKey,
  owner: PublicKey,
  shop: PublicKey,
): Promise<string> {
  const client = new OathClient({ connection });
  const purse = await client.fetchPurse(owner, oath);
  if (!purse) throw new Error("This oath has no purse");

  const ix = await client.buildPayIx({
    agent: agent.publicKey,
    oath,
    purse: purse.address,
    mint: purse.mint,
    recipient: shop,
    amount: usdc("2.50"),
  });
  return client.send([ix], [feePayer, agent]);
}
