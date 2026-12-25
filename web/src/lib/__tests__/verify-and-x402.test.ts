import { Keypair } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

const fetchOathViewMock = vi.fn();

vi.mock("@/lib/solana/oath", () => ({
  fetchOathView: (...args: unknown[]) => fetchOathViewMock(...args),
}));

import { POST as verifyPost } from "@/app/api/oath/[id]/verify/route";
import { POST as x402BookPost } from "@/app/api/x402/book/route";

describe("oath verify & x402 on-chain gate routes", () => {
  const oathPda = Keypair.generate().publicKey.toBase58();
  const recipient = Keypair.generate().publicKey.toBase58();
  const attacker = Keypair.generate().publicKey.toBase58();

  const activeOath = {
    oath_pda: oathPda,
    user_pubkey: Keypair.generate().publicKey.toBase58(),
    agent_pubkey: Keypair.generate().publicKey.toBase58(),
    oath_id: "1",
    purpose: "Dinner",
    spend_cap: "200000000",
    spent: "50000000",
    per_tx_cap: "60000000",
    stake_amount: "50000000",
    stake_vault: Keypair.generate().publicKey.toBase58(),
    allowed_action_types: ["Payment", "ApiCall"],
    allowed_recipients: [recipient],
    expiry: Math.floor(Date.now() / 1000) + 3600,
    created_at: Math.floor(Date.now() / 1000) - 60,
    status: "Active",
    action_count: 1,
  };

  it("POST /api/oath/[id]/verify allows in-scope action and rejects rogue recipient", async () => {
    fetchOathViewMock.mockResolvedValue(activeOath);

    const okRes = await verifyPost(
      new Request(`http://localhost/api/oath/${oathPda}/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action_type: "Payment",
          recipient,
          amount_usdc: 40,
        }),
      }),
      { params: { id: oathPda } },
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      allowed: boolean;
      remaining_budget_usdc: number;
    };
    expect(okJson.allowed).toBe(true);
    expect(okJson.remaining_budget_usdc).toBe(110);

    const badRes = await verifyPost(
      new Request(`http://localhost/api/oath/${oathPda}/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action_type: "Payment",
          recipient: attacker,
          amount_usdc: 40,
        }),
      }),
      { params: { id: oathPda } },
    );
    const badJson = (await badRes.json()) as { allowed: boolean; code: string };
    expect(badJson.allowed).toBe(false);
    expect(badJson.code).toBe("RecipientNotAllowed");
  });

  it("POST /api/x402/book returns 403 on revoked x-oath-pda and 402 without x-payment", async () => {
    fetchOathViewMock.mockResolvedValue({ ...activeOath, status: "Revoked" });

    const blocked = await x402BookPost(
      new Request("http://localhost/api/x402/book", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-oath-pda": oathPda,
          "x-payment": "sig_123",
        },
        body: JSON.stringify({
          restaurant: "Uchi",
          party_size: 4,
          time_iso: "2026-12-05T19:00:00Z",
          price_usdc: 50,
        }),
      }),
    );
    expect(blocked.status).toBe(403);

    fetchOathViewMock.mockResolvedValue(activeOath);
    const challenge = await x402BookPost(
      new Request("http://localhost/api/x402/book", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-oath-pda": oathPda,
        },
        body: JSON.stringify({
          restaurant: "Uchi",
          party_size: 4,
          time_iso: "2026-12-05T19:00:00Z",
          price_usdc: 50,
        }),
      }),
    );
    expect(challenge.status).toBe(402);
  });

  it("POST /api/x402/book refuses a payment header without x-oath-pda", async () => {
    const res = await x402BookPost(
      new Request("http://localhost/api/x402/book", {
        method: "POST",
        headers: { "content-type": "application/json", "x-payment": "sig_123" },
        body: JSON.stringify({
          restaurant: "Uchi",
          party_size: 4,
          time_iso: "2026-12-05T19:00:00Z",
          price_usdc: 50,
        }),
      }),
    );
    expect(res.status).toBe(403);
  });
});
