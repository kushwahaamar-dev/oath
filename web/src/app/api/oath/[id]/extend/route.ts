import { NextResponse } from "next/server";
import { PublicKey, Transaction } from "@solana/web3.js";
import { z } from "zod";

import { log } from "@/lib/logger";
import { getConnection } from "@/lib/solana/client";
import { buildExtendIx, fetchOathView } from "@/lib/solana/oath";
import { usdcToMicro } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  extend_hours: z.number().positive().max(168).optional(),
  new_spend_cap_usdc: z.number().positive().max(100_000).optional(),
  new_per_tx_cap_usdc: z.number().positive().max(100_000).optional(),
});

export async function POST(
  req: Request,
  { params }: { params: { id: string } },
): Promise<Response> {
  let pk: PublicKey;
  try {
    pk = new PublicKey(params.id);
  } catch {
    return NextResponse.json({ error: "invalid oath pda" }, { status: 400 });
  }

  const json = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const view = await fetchOathView(pk);
  if (!view) {
    return NextResponse.json({ error: "oath not found" }, { status: 404 });
  }
  if (view.status !== "Active") {
    return NextResponse.json(
      { error: `oath is ${view.status}, cannot extend` },
      { status: 409 },
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const newExpiry = parsed.data.extend_hours
    ? Math.max(view.expiry, nowSec) + Math.round(parsed.data.extend_hours * 3600)
    : null;
  const newSpendCap = parsed.data.new_spend_cap_usdc
    ? usdcToMicro(parsed.data.new_spend_cap_usdc)
    : null;
  const newPerTxCap = parsed.data.new_per_tx_cap_usdc
    ? usdcToMicro(parsed.data.new_per_tx_cap_usdc)
    : null;

  if (!newExpiry && !newSpendCap && !newPerTxCap) {
    return NextResponse.json(
      { error: "provide extend_hours, new_spend_cap_usdc, or new_per_tx_cap_usdc" },
      { status: 400 },
    );
  }

  const user = new PublicKey(view.user_pubkey);
  const ix = await buildExtendIx({
    user,
    oath: pk,
    newExpiry,
    newSpendCap,
    newPerTxCap,
  });

  const conn = getConnection();
  const { blockhash, lastValidBlockHeight } =
    await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: user,
    recentBlockhash: blockhash,
  }).add(ix);

  const serialized = tx
    .serialize({ requireAllSignatures: false, verifySignatures: false })
    .toString("base64");

  log.info("api.extend.prepared", { oath: pk.toBase58(), newExpiry });

  return NextResponse.json({
    unsigned_tx_b64: serialized,
    blockhash,
    last_valid_block_height: lastValidBlockHeight,
  });
}
