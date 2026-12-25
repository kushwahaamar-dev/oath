import { SPARE_RPC_URL } from "./config";

/** A slow devnet is normal. Give up after a few seconds so pages can say so. */
const TIMEOUT_MS = 4000;

/**
 * A fetch that asks a second node when the first is busy, broken or silent.
 * Devnet's public node turns away servers that ask it a lot.
 */
export const withSpare =
  (spare: string | undefined): typeof fetch =>
  async (input, init) => {
    const ask = (node: typeof input) =>
      fetch(node, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!spare) return ask(input);
    const answer = await ask(input).catch(() => null);
    return answer?.ok ? answer : ask(spare);
  };

export const rpcFetch = withSpare(SPARE_RPC_URL);
