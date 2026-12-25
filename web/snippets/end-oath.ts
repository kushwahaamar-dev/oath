import { OathClient } from "@oath-protocol/sdk";
import type { Connection, Keypair, PublicKey } from "@solana/web3.js";

/**
 * The owner ends the oath and takes the money back. The second half is plain
 * token instructions, so it works even if the Oath program does not.
 */
export async function endOath(
  connection: Connection,
  owner: Keypair,
  agent: PublicKey,
  oath: PublicKey,
): Promise<string> {
  const client = new OathClient({ connection });
  return client.send(
    [
      await client.buildRevokeOathIx({
        oathPda: oath,
        user: owner.publicKey,
        agent,
      }),
      ...(await client.buildClosePurseIxs({ user: owner.publicKey, oath })),
    ],
    [owner],
  );
}
