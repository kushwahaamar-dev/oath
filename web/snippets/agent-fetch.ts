import { createOathFetch, OathClient } from "@oath-protocol/sdk";
import type { Connection, Keypair, PublicKey } from "@solana/web3.js";

/**
 * A `fetch` that pays. When a site answers 402 Payment Required it pays from
 * the oath's purse and asks again. If the oath does not allow the payment it
 * throws an `OathViolationError` and sends nothing.
 */
export function payingFetch(
  connection: Connection,
  agent: Keypair,
  oath: PublicKey,
): typeof fetch {
  return createOathFetch({
    client: new OathClient({ connection }),
    agent,
    oath,
  });
}
