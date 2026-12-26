import { Connection, type SignatureStatus } from "@solana/web3.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A fetch that waits its turn. Public nodes answer 429 to anyone who asks a
 * lot, and say for how many seconds to leave them alone.
 */
export const patient =
  (ask: typeof fetch = fetch, patienceMs = 30_000): typeof fetch =>
  async (...request) => {
    const giveUp = Date.now() + patienceMs;
    for (;;) {
      const answer = await ask(...request);
      if (answer.status !== 429) return answer;
      const wait = (Number(answer.headers.get("retry-after")) || 2) * 1000;
      if (Date.now() + wait > giveUp) return answer;
      await sleep(wait);
    }
  };

/** A connection that waits when the node is busy instead of failing. */
export const openConnection = (url: string) =>
  new Connection(url, {
    commitment: "confirmed",
    fetch: patient(),
    disableRetryOnRateLimit: true,
  });

/**
 * Ask until the chain has the transaction. Null means it is too old to land.
 *
 * web3.js has `confirmTransaction` for this, but that needs a web socket, and
 * it keeps asking in the background, where an error ends the whole process.
 */
export async function waitForTransaction(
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
      tries % 5 === 0 &&
      (await connection.getBlockHeight()) > lastValidBlockHeight
    )
      return null;
    // Slower each time: a public node takes about ten of these in ten seconds.
    await sleep(Math.min(2000, 500 * 1.5 ** (tries - 1)));
  }
}
