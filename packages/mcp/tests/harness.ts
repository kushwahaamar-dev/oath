import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createShop } from "@oath-protocol/sandbox";
import { X402_NETWORKS } from "@oath-protocol/sdk";
import type { Keypair, PublicKey } from "@solana/web3.js";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { toFacilitatorSvmSigner } from "@x402/svm";
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

export const MCP_BIN =
  process.env.OATH_MCP_BIN ??
  fileURLToPath(new URL("../dist/bin.js", import.meta.url));
export const CLI_BIN = fileURLToPath(
  new URL("../../cli/dist/bin.js", import.meta.url),
);

export function requireBuilt(path: string) {
  if (!existsSync(path)) {
    throw new Error(`${path} is missing. Run "npm run build" first.`);
  }
}

export interface Talk {
  client: Client;
  /** Call a tool and return its text and whether it reported an error. */
  call(
    name: string,
    args?: Record<string, unknown>,
  ): Promise<{ text: string; isError: boolean }>;
  close(): Promise<void>;
}

/** Start the built server as a child process and speak MCP to it over stdio. */
export async function talk(
  args: string[],
  env: Record<string, string> = {},
  bin = MCP_BIN,
): Promise<Talk> {
  requireBuilt(bin);
  const client = new Client({ name: "oath-test", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [bin, ...args],
      env: { PATH: process.env.PATH ?? "", ...env },
      stderr: "pipe",
    }),
  );
  return {
    client,
    async call(name, toolArgs = {}) {
      const result = await client.callTool({ name, arguments: toolArgs });
      const [first] = result.content as { type: string; text: string }[];
      return { text: first!.text, isError: result.isError === true };
    },
    close: () => client.close(),
  };
}

/**
 * A shop on a real chain, run by the official x402 library behind a local web
 * server. `cashier` pays the network fees.
 */
export async function chainShop(options: {
  rpc: string;
  cashier: Keypair;
  payTo: PublicKey;
  mint: PublicKey;
  price: bigint;
  served: string[];
}): Promise<{ url: string; server: Server }> {
  const signer = toFacilitatorSvmSigner(
    await createKeyPairSignerFromBytes(options.cashier.secretKey),
    { defaultRpcUrl: options.rpc },
  );
  const shop = createShop({
    signer,
    network: X402_NETWORKS.devnet,
    payTo: options.payTo,
    mint: options.mint,
    price: options.price,
    description: "Report",
    serve: (request) => {
      options.served.push(new URL(request.url).pathname);
      return Response.json({ report: "up 3%" });
    },
  });
  const server = createServer((req, res) => {
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}${req.url}`;
    shop(
      new Request(url, { method: req.method, headers: req.headers as never }),
    )
      .then(async (response) => {
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      })
      .catch((err: unknown) => {
        res.writeHead(500).end(String(err));
      });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
}
