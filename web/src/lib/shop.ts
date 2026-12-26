import { createShop } from "@oath-protocol/sandbox/shop";
import { X402_NETWORKS } from "@oath-protocol/sdk";
import {
  createDefaultRpcTransport,
  createKeyPairSignerFromBytes,
  createSolanaRpcFromTransport,
  devnet,
  type RpcTransportDevnet,
} from "@solana/kit";
import { PublicKey } from "@solana/web3.js";
import { type FacilitatorSvmSigner, toFacilitatorSvmSigner } from "@x402/svm";

import { challenge } from "./challenge";
import type { Challenge } from "./challenge-type";
import { RPC_URL, SPARE_RPC_URL } from "./config";
import { parseKeypair } from "./sponsor";
import { fetchSpaceWeather, type SpaceWeather } from "./weather";

/** $0.50, in millionths. */
export const PRICE = 500_000n;

export function buildShop(
  signer: FacilitatorSvmSigner,
  where: Pick<Challenge, "shop" | "mint" | "circleUsdc">,
  report: () => Promise<SpaceWeather>,
) {
  return createShop({
    signer,
    network: X402_NETWORKS.devnet,
    payTo: new PublicKey(where.shop),
    // The challenge's own coin first: the SDK pays the first offer it can.
    mint: [where.mint, ...where.circleUsdc].map((m) => new PublicKey(m)),
    price: PRICE,
    description: "Space weather report from NOAA",
    // The shop is paid only if this returns a good answer.
    serve: async () => Response.json(await report()),
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Asks these nodes in turn until one answers, for up to `patienceMs`. Once a
 * payment is sent the shop has to learn how it ended, and the payment library
 * takes a busy node's refusal for a failed payment.
 */
export function askInTurn(urls: string[], patienceMs = 25_000) {
  const nodes = urls.map((url) =>
    createDefaultRpcTransport({ url: devnet(url) }),
  );
  return (async (request) => {
    const giveUp = Date.now() + patienceMs;
    // The library asks this four times a second, and a public node allows one.
    const { method } = request.payload as { method?: string };
    if (method === "getSignatureStatuses") await sleep(750);
    for (let turn = 1; ; turn++) {
      try {
        return await nodes[(turn - 1) % nodes.length]!(request);
      } catch (error) {
        if (Date.now() > giveUp) throw error;
        if (turn % nodes.length === 0) await sleep(1000);
      }
    }
  }) as RpcTransportDevnet;
}

let shop: ReturnType<typeof buildShop> | undefined;

/** The shop behind /api/shop/space-weather, or null when the site is not set up. */
export async function getShop() {
  const secret = process.env.SPONSOR_SECRET_KEY;
  if (!challenge || !secret) return null;
  if (!shop) {
    const feePayer = await createKeyPairSignerFromBytes(
      parseKeypair(secret).secretKey,
    );
    shop = buildShop(
      // By network: given a connection alone, the library does not recognise it.
      toFacilitatorSvmSigner(feePayer, {
        [X402_NETWORKS.devnet]: createSolanaRpcFromTransport(
          askInTurn(SPARE_RPC_URL ? [RPC_URL, SPARE_RPC_URL] : [RPC_URL]),
        ),
      }),
      challenge,
      () => fetchSpaceWeather(),
    );
  }
  return shop;
}
