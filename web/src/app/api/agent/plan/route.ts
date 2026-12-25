import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { z } from "zod";

import { env } from "@/lib/config";
import { proposeOath } from "@/lib/gemini/propose-oath";
import { log } from "@/lib/logger";
import { prepareCreateOath, resolveRecipients } from "@/lib/services/oath-service";
import { loadKeypair } from "@/lib/solana/client";
import { synthesize } from "@/lib/tts/eleven-labs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  request: z.string().min(3).max(2000),
  user_pubkey: z.string().min(32),
  agent_pubkey: z.string().min(32).optional(),
  oath_id: z
    .string()
    .regex(/^\d+$/)
    .default(() => `${Math.floor(Date.now() / 1000)}`),
});

/**
 * Plan an oath: Gemini drafts the proposal, ElevenLabs narrates it,
 * and we derive the PDAs so the UI can link to them. The actual
 * create_oath transaction is built + partial-signed separately in
 * /api/agent/sign-tx so its blockhash is fresh at signing time.
 */
export async function POST(req: Request): Promise<Response> {
  const json = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { request, user_pubkey, oath_id } = parsed.data;

  const agentKp = loadKeypair(env.AGENT_KEYPAIR_PATH);
  const agentPubkey = agentKp.publicKey;
  if (parsed.data.agent_pubkey && parsed.data.agent_pubkey !== agentPubkey.toBase58()) {
    return NextResponse.json(
      { error: "agent_pubkey does not match the server agent key" },
      { status: 400 },
    );
  }

  const proposal = await proposeOath(request);
  const user = new PublicKey(user_pubkey);
  const recipients = resolveRecipients(proposal.allowed_recipient_hints);

  const { oath, vault, expiry } = await prepareCreateOath({
    user,
    agent: agentPubkey,
    proposal,
    resolvedRecipients: recipients,
    oathId: BigInt(oath_id),
  });

  const audio = await synthesize(proposal.voice_summary);

  log.info("api.plan.ok", {
    oath: oath.toBase58(),
    stake_sol: proposal.stake_amount_sol,
  });

  return NextResponse.json({
    proposal,
    resolved_recipients: recipients.map((r) => r.toBase58()),
    agent_pubkey: agentPubkey.toBase58(),
    oath_pda: oath.toBase58(),
    stake_vault: vault.toBase58(),
    oath_id,
    expiry_unix: Number(expiry),
    voice_audio_b64: audio,
  });
}
