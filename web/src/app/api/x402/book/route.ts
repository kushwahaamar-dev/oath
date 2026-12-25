import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { z } from "zod";

import { fetchOathView } from "@/lib/solana/oath";
import { usdcToMicro } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * x402 + Oath-gated booking endpoint.
 *
 * 1. Without `x-payment`, returns HTTP 402 with the x402 payment challenge.
 * 2. Requires `x-oath-pda` and verifies the Oath directly against Solana
 *    RPC — refusing Revoked, Slashed, Expired, or missing oaths with HTTP 403.
 */
const Body = z.object({
  restaurant: z.string(),
  party_size: z.number().int().positive(),
  time_iso: z.string(),
  price_usdc: z.number().positive(),
});

export async function POST(req: Request): Promise<Response> {
  const paymentHeader = req.headers.get("x-payment");
  const oathPdaHeader = req.headers.get("x-oath-pda");
  const json = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const challenge = () =>
    NextResponse.json(
      {
        asset: "USDC",
        amount_micro: usdcToMicro(parsed.data.price_usdc).toString(),
        recipient: "oath_demo_booker_pubkey",
        network: "solana-devnet",
        oath_required: true,
      },
      { status: 402 },
    );

  if (!oathPdaHeader) {
    if (!paymentHeader) {
      return challenge();
    }
    return NextResponse.json(
      { error: "x-oath-pda header required", code: "OathRequired" },
      { status: 403 },
    );
  }

  let pk: PublicKey;
  try {
    pk = new PublicKey(oathPdaHeader);
  } catch {
    return NextResponse.json(
      { error: "invalid x-oath-pda header" },
      { status: 403 },
    );
  }

  const oath = await fetchOathView(pk);
  if (!oath) {
    return NextResponse.json(
      { error: "oath not found on-chain", code: "OathNotFound" },
      { status: 403 },
    );
  }
  if (oath.status !== "Active") {
    return NextResponse.json(
      {
        error: `oath is ${oath.status}; refusing service`,
        code: "OathNotActive",
      },
      { status: 403 },
    );
  }
  if (Math.floor(Date.now() / 1000) >= oath.expiry) {
    return NextResponse.json(
      { error: "oath expired; refusing service", code: "OathExpired" },
      { status: 403 },
    );
  }

  if (!paymentHeader) {
    return challenge();
  }

  return NextResponse.json({
    confirmation: `OATH-${Date.now().toString(36).toUpperCase()}`,
    restaurant: parsed.data.restaurant,
    party_size: parsed.data.party_size,
    time_iso: parsed.data.time_iso,
    paid_usdc: parsed.data.price_usdc,
    settlement: paymentHeader,
    oath_verified: true,
  });
}
