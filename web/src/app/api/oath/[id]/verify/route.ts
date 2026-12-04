import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { z } from "zod";

import { fetchOathView } from "@/lib/solana/oath";
import { ActionTypeSchema } from "@/lib/types";
import { microToUsdc, usdcToMicro } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VerifyBody = z.object({
  action_type: ActionTypeSchema,
  recipient: z.string(),
  amount_usdc: z.number().min(0),
});

/**
 * External verifier endpoint for downstream x402 APIs, MCP hosts, and
 * third-party protocols. Evaluates an intended action against live
 * on-chain Solana state and returns an authoritative scope verdict.
 */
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
  const parsed = VerifyBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const view = await fetchOathView(pk);
  if (!view) {
    return NextResponse.json(
      { allowed: false, code: "OathNotFound", reason: "Oath PDA not found on-chain." },
      { status: 404 },
    );
  }

  const deny = (code: string, reason: string) =>
    NextResponse.json(
      { allowed: false, code, reason, oath_status: view.status },
      { status: 200 },
    );

  if (view.status !== "Active") {
    return deny("OathNotActive", `Oath status is ${view.status}.`);
  }

  const now = Math.floor(Date.now() / 1000);
  if (now >= view.expiry) {
    return deny("OathExpired", "Oath has expired.");
  }

  const { action_type, recipient, amount_usdc } = parsed.data;
  const movesValue = action_type === "Payment" || action_type === "TokenTransfer";
  if (movesValue && amount_usdc <= 0) {
    return deny("ZeroAmount", `${action_type} requires a positive amount.`);
  }

  if (!view.allowed_action_types.includes(action_type)) {
    return deny(
      "UnauthorizedActionType",
      `Action type ${action_type} is not permitted.`,
    );
  }

  if (!view.allowed_recipients.includes(recipient)) {
    return deny("RecipientNotAllowed", "Recipient is not in the oath whitelist.");
  }

  const amountMicro = usdcToMicro(amount_usdc);
  const perTxCap = BigInt(view.per_tx_cap);
  const spendCap = BigInt(view.spend_cap);
  const spent = BigInt(view.spent);

  if (amountMicro > perTxCap) {
    return deny(
      "PerTxCapExceeded",
      `Amount $${amount_usdc} exceeds per-tx cap $${microToUsdc(perTxCap)}.`,
    );
  }

  if (spent + amountMicro > spendCap) {
    return deny(
      "SpendCapExceeded",
      `Cumulative spend would exceed cap $${microToUsdc(spendCap)}.`,
    );
  }

  const remainingAfter = spendCap - (spent + amountMicro);
  return NextResponse.json({
    allowed: true,
    oath_pda: view.oath_pda,
    oath_status: view.status,
    remaining_budget_usdc: microToUsdc(remainingAfter),
    action_count: view.action_count,
  });
}
