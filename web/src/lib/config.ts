export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ?? "https://api.devnet.solana.com";

const isDevnet = RPC_URL.includes("devnet.solana.com");

/** A second public devnet node, for the server to ask when the first is busy. */
export const SPARE_RPC_URL = isDevnet
  ? "https://devnet.rpcpool.com"
  : undefined;

/** Where this site lives, for the links that have to be whole. */
export const SITE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : "http://localhost:42013";

export const explorerTx = (signature: string) =>
  `https://explorer.solana.com/tx/${signature}?${clusterQuery()}`;

export const explorerAddress = (address: string) =>
  `https://explorer.solana.com/address/${address}?${clusterQuery()}`;

function clusterQuery() {
  return isDevnet
    ? "cluster=devnet"
    : `cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
}

/** The only command Oath asks you to run on your own machine. */
export const MCP_COMMAND =
  "claude mcp add oath -- npx -y https://github.com/kushwahaamar-dev/oath/releases/latest/download/oath-mcp.tgz --practice";

export const SDK_INSTALL =
  "npm install https://github.com/kushwahaamar-dev/oath/releases/latest/download/oath-sdk.tgz";
