import type { OathTemplate } from "./types.js";

export const OATH_TEMPLATES: readonly OathTemplate[] = [
  {
    id: "defi-swap-guard",
    title: "DeFi Swap Guard",
    category: "DeFi",
    description:
      "Constrain an autonomous trading agent to Jupiter swaps with strict per-trade and daily USDC caps.",
    purpose:
      "Execute spot swaps on Jupiter within $500 daily volume and $150 per-swap cap over 24 hours.",
    spendCapUsdc: 500,
    perTxCapUsdc: 150,
    expiryHours: 24,
    stakeSol: 0.05,
    allowedActionTypes: ["TokenTransfer", "ApiCall"],
    allowedDomains: ["quote-api.jup.ag", "api.jup.ag", "price.jup.ag"],
    recipientHints: ["Jupiter Aggregator v6", "USDC Treasury Vault"],
  },
  {
    id: "concierge-booking",
    title: "Concierge Booking",
    category: "Commerce",
    description:
      "Authorize a personal assistant to research venues and pay x402 booking endpoints under $200.",
    purpose:
      "Book dinner for 4 tonight in downtown Austin under $200 total and $120 per transaction.",
    spendCapUsdc: 200,
    perTxCapUsdc: 120,
    expiryHours: 6,
    stakeSol: 0.05,
    allowedActionTypes: ["Payment", "ApiCall", "DataRead"],
    allowedDomains: ["places.googleapis.com", "x402.oath.fi"],
    recipientHints: ["Uchi Austin", "Comedor Austin", "Red Ash Italia"],
  },
  {
    id: "research-api-budget",
    title: "Paid Research API Budget",
    category: "Research",
    description:
      "Metered x402 API budget for an autonomous analyst querying paid market and RPC feeds.",
    purpose:
      "Query paid on-chain analytics and research endpoints up to $40 total, max $5 per call, for 12 hours.",
    spendCapUsdc: 40,
    perTxCapUsdc: 5,
    expiryHours: 12,
    stakeSol: 0.02,
    allowedActionTypes: ["Payment", "ApiCall", "DataRead"],
    allowedDomains: ["api.helius.xyz", "api.birdeye.so", "api.dune.com"],
    recipientHints: ["Helius RPC Gateway", "Birdeye Data Feed", "Dune x402"],
  },
  {
    id: "treasury-sub-agent",
    title: "DAO Treasury Sub-Agent",
    category: "Treasury",
    description:
      "Delegated sub-oath for recurring contributor payouts and infrastructure renewals.",
    purpose:
      "Pay approved contributor and RPC invoices up to $1,000 total and $250 per invoice over 48 hours.",
    spendCapUsdc: 1000,
    perTxCapUsdc: 250,
    expiryHours: 48,
    stakeSol: 0.1,
    allowedActionTypes: ["Payment", "TokenTransfer"],
    allowedDomains: ["api.squads.so", "billing.helius.xyz"],
    recipientHints: ["Squads Ops Multisig", "Helius Billing", "Vercel Billing"],
  },
  {
    id: "mcp-tool-sandbox",
    title: "MCP Tool Sandbox",
    category: "Tooling",
    description:
      "Zero-spend read-only sandbox for MCP tool agents that must never move funds or call external APIs.",
    purpose:
      "Read-only workspace and data inspection with strict $1 micro-cap and zero transfer permissions.",
    spendCapUsdc: 1,
    perTxCapUsdc: 1,
    expiryHours: 4,
    stakeSol: 0.01,
    allowedActionTypes: ["DataRead", "MultimodalInput"],
    allowedDomains: ["localhost"],
    recipientHints: ["Local MCP Host"],
  },
] as const;

export function getOathTemplate(id: string): OathTemplate | undefined {
  return OATH_TEMPLATES.find((t) => t.id === id);
}

export function instantiateTemplate(
  id: string,
  overrides: Partial<Omit<OathTemplate, "id">> = {},
): OathTemplate {
  const base = getOathTemplate(id);
  if (!base) {
    throw new Error(`Unknown Oath template: ${id}`);
  }
  return {
    ...base,
    ...overrides,
    allowedActionTypes: overrides.allowedActionTypes ?? [...base.allowedActionTypes],
    allowedDomains: overrides.allowedDomains ?? [...base.allowedDomains],
    recipientHints: overrides.recipientHints ?? [...base.recipientHints],
  };
}
