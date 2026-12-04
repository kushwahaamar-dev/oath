import { NextResponse } from "next/server";
import { PublicKey, Transaction } from "@solana/web3.js";
import { z } from "zod";

import { log } from "@/lib/logger";
import { getConnection } from "@/lib/solana/client";
import { buildExpireIx, fetchOathView } from "@/lib/solana/oath";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  keeper_pubkey: z.string(),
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
    return NextResponse.json({ error: "keeper_pubkey required" }, { status: 400 });
  }

  let keeper: PublicKey;
  try {
    keeper = new PublicKey(parsed.data.keeper_pubkey);
  } catch {
    return NextResponse.json({ error: "invalid keeper_pubkey" }, { status: 400 });
  }

  const view = await fetchOathView(pk);
  if (!view) {
    return NextResponse.json({ error: "oath not found" }, { status: 404 });
  }
  if (view.status !== "Active") {
    return NextResponse.json(
      { error: `oath is ${view.status}, cannot expire` },
      { status: 409 },
    );
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec < view.expiry) {
    return NextResponse.json(
      { error: "oath has not yet expired" },
      { status: 409 },
    );
  }

  const ix = await buildExpireIx({
    keeper,
    oath: pk,
    agent: new PublicKey(view.agent_pubkey),
    vault: new PublicKey(view.stake_vault),
  });

  const conn = getConnection();
  const { blockhash, lastValidBlockHeight } =
    await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: keeper,
    recentBlockhash: blockhash,
  }).add(ix);

  const serialized = tx
    .serialize({ requireAllSignatures: false, verifySignatures: false })
    .toString("base64");

  log.info("api.expire.prepared", {
    oath: pk.toBase58(),
    keeper: keeper.toBase58(),
  });

  return NextResponse.json({
    unsigned_tx_b64: serialized,
    blockhash,
    last_valid_block_height: lastValidBlockHeight,
  });
}
