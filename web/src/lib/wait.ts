import type { Connection, SignatureStatus } from "@solana/web3.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Ask until the chain has the transaction, or until it is too old to land,
 * which gives null. Asking works everywhere the page does. A subscription
 * would need a web socket, which many networks block.
 */
export async function waitFor(
  connection: Connection,
  signature: string,
  lastValidBlockHeight: number,
): Promise<SignatureStatus | null> {
  for (let tries = 1; ; tries++) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const status = value[0];
    if (status?.confirmationStatus && status.confirmationStatus !== "processed")
      return status;
    if (
      tries % 8 === 0 &&
      (await connection.getBlockHeight()) > lastValidBlockHeight
    )
      return null;
    await sleep(500);
  }
}
