import { acceptOathPayments } from "@oath-protocol/sdk";
import { type Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { x402Facilitator } from "@x402/core/facilitator";
import {
  type HTTPRequestContext,
  type HTTPResponseInstructions,
  x402HTTPResourceServer,
  x402ResourceServer,
} from "@x402/core/server";
import type { Network } from "@x402/core/types";
import type { FacilitatorSvmSigner } from "@x402/svm";
import { ExactSvmScheme as ExactFacilitator } from "@x402/svm/exact/facilitator";
import { ExactSvmScheme as ExactServer } from "@x402/svm/exact/server";
import bs58 from "bs58";

import type { SandboxConnection } from "./connection.js";

export interface ShopOptions {
  /** Checks payments, pays their network fee and sends them. */
  signer: FacilitatorSvmSigner;
  network: Network;
  payTo: PublicKey;
  /** The token to be paid in. Give several to accept any of them. */
  mint: PublicKey | readonly PublicKey[];
  /** Price in the token's smallest unit. */
  price: bigint;
  description: string;
  /**
   * What the buyer gets. Runs once the payment has been checked, and is sent once
   * the money has arrived. A payment can still fail in between, so if this costs
   * you much or cannot be undone, take the money first.
   */
  serve: (request: Request) => Promise<Response> | Response;
}

function describe(request: Request): HTTPRequestContext {
  const url = new URL(request.url);
  const header = (name: string) => request.headers.get(name) ?? undefined;
  return {
    path: url.pathname,
    method: request.method,
    paymentHeader: header("payment-signature"),
    adapter: {
      getHeader: header,
      getMethod: () => request.method,
      getPath: () => url.pathname,
      getUrl: () => request.url,
      getAcceptHeader: () => header("accept") ?? "",
      getUserAgent: () => header("user-agent") ?? "",
    },
  };
}

const respond = ({ status, headers, body, isHtml }: HTTPResponseInstructions) =>
  new Response(isHtml ? String(body) : JSON.stringify(body ?? {}), {
    status,
    headers,
  });

/**
 * A page that costs money, as an ordinary web handler. Payments are requested,
 * checked and settled by the official x402 library; `acceptOathPayments` is
 * the only part that knows about Oath.
 */
export function createShop(
  shop: ShopOptions,
): (request: Request) => Promise<Response> {
  const facilitator = new x402Facilitator().register(
    shop.network,
    new ExactFacilitator(shop.signer, undefined, acceptOathPayments),
  );
  const server = new x402HTTPResourceServer(
    new x402ResourceServer({
      verify: (payload, requirements) =>
        facilitator.verify(payload, requirements),
      settle: (payload, requirements) =>
        facilitator.settle(payload, requirements),
      getSupported: async () => facilitator.getSupported() as never,
    }).register(shop.network, new ExactServer()),
    {
      accepts: [shop.mint].flat().map((mint) => ({
        scheme: "exact",
        network: shop.network,
        payTo: shop.payTo.toBase58(),
        price: { asset: mint.toBase58(), amount: shop.price.toString() },
      })),
      description: shop.description,
      mimeType: "application/json",
    },
  );
  let ready: Promise<void> | undefined;

  return async (request) => {
    await (ready ??= server.initialize());
    const context = describe(request);
    const result = await server.processHTTPRequest(context);
    if (result.type === "payment-error") return respond(result.response);
    if (result.type === "no-payment-required") return shop.serve(request);

    const response = await shop.serve(request);
    if (!response.ok) {
      await result.cancellationDispatcher.cancel({
        reason: "handler_failed",
        responseStatus: response.status,
      });
      return response;
    }
    const body = Buffer.from(await response.arrayBuffer());
    const settled = await server.processSettlement(
      result.paymentPayload,
      result.paymentRequirements,
      result.declaredExtensions,
      { request: context, responseBody: body },
    );
    if (!settled.success) return respond(settled.response);
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(settled.headers))
      headers.set(name, value);
    return new Response(body, { status: response.status, headers });
  };
}

/** Lets the official x402 library check and send payments on a sandbox chain. */
export function sandboxShopSigner(
  connection: SandboxConnection,
  feePayer: Keypair,
): FacilitatorSvmSigner {
  const sign = (transaction: string) => {
    const tx = VersionedTransaction.deserialize(
      Buffer.from(transaction, "base64"),
    );
    tx.sign([feePayer]);
    return tx;
  };
  return {
    getAddresses: () => [feePayer.publicKey.toBase58() as never],
    signTransaction: async (transaction) =>
      Buffer.from(sign(transaction).serialize()).toString("base64"),
    simulateTransaction: async (transaction) =>
      void connection.simulate(sign(transaction)),
    simulateTransactionWithInnerInstructions: async (transaction) => ({
      innerInstructions: connection
        .simulate(sign(transaction))
        .innerInstructions()
        .map((group, index) => ({
          index,
          instructions: group.map((inner) => {
            const ix = inner.instruction();
            return {
              programIdIndex: ix.programIdIndex(),
              accounts: [...ix.accounts()],
              data: bs58.encode(ix.data()),
            };
          }),
        })),
    }),
    sendTransaction: (transaction) =>
      connection.sendRawTransaction(Buffer.from(transaction, "base64")),
    confirmTransaction: async (signature) => {
      await connection.confirmTransaction(signature);
      return { slot: 0 };
    },
    getConfirmedTransactionInnerInstructions: async (signature) => {
      const tx = await connection.getParsedTransaction(signature);
      return {
        innerInstructions: (tx?.meta?.innerInstructions ?? null) as never,
      };
    },
    getTokenAccountBalance: async (address) => {
      const { value } = await connection.getTokenAccountBalance(
        new PublicKey(address),
      );
      return BigInt(value.amount);
    },
    fetchAddressLookupTables: async () => ({}),
  };
}
