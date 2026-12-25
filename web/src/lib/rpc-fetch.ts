/** A slow devnet is normal. Give up after a few seconds so pages can say so. */
const TIMEOUT_MS = 4000;

export const rpcFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
