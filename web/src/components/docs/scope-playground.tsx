"use client";

import * as React from "react";
import { CheckCircle2, Loader2, ShieldAlert, Sparkles } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionType } from "@/lib/types";

const ACTION_TYPES: ActionType[] = [
  "Payment",
  "TokenTransfer",
  "ApiCall",
  "DataRead",
  "Signature",
  "MultimodalInput",
];

const ATTACKER_EXAMPLE = "11111111111111111111111111111111";

interface VerifyResponse {
  allowed?: boolean;
  code?: string;
  reason?: string;
  oath_status?: string;
  remaining_budget_usdc?: number;
  error?: string;
}

export function ScopePlayground(): JSX.Element {
  const [oathPda, setOathPda] = React.useState("");
  const [actionType, setActionType] = React.useState<ActionType>("Payment");
  const [recipient, setRecipient] = React.useState("");
  const [amount, setAmount] = React.useState("45");
  const [loading, setLoading] = React.useState(false);
  const [loadingSample, setLoadingSample] = React.useState(false);
  const [verdict, setVerdict] = React.useState<VerifyResponse | null>(null);

  async function loadLatestDevnetOath(): Promise<void> {
    setLoadingSample(true);
    setVerdict(null);
    try {
      const res = await fetch("/api/dashboard/feed");
      if (!res.ok) throw new Error(`feed ${res.status}`);
      const data = (await res.json()) as {
        oaths?: Array<{
          oath_pda: string;
          allowed_recipients?: string[];
          status?: string;
        }>;
      };
      const pick =
        data.oaths?.find((o) => o.status === "Active") ?? data.oaths?.[0];
      if (pick) {
        setOathPda(pick.oath_pda);
        if (pick.allowed_recipients?.[0]) {
          setRecipient(pick.allowed_recipients[0]);
        }
      }
    } catch (err) {
      setVerdict({ error: (err as Error).message });
    } finally {
      setLoadingSample(false);
    }
  }

  async function runVerify(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!oathPda.trim() || !recipient.trim()) return;
    setLoading(true);
    setVerdict(null);
    try {
      const res = await fetch(`/api/oath/${oathPda.trim()}/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action_type: actionType,
          recipient: recipient.trim(),
          amount_usdc: Number(amount) || 0,
        }),
      });
      const body = (await res.json()) as VerifyResponse;
      setVerdict(body);
    } catch (err) {
      setVerdict({ error: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="chamber-surface rounded-[24px] border border-white/10 p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.28em] text-muted-foreground">
            Live Devnet Verifier · POST /api/oath/[id]/verify
          </div>
          <h2 className="mt-1 font-display text-2xl">
            Interactive scope &amp; attack simulator
          </h2>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={loadLatestDevnetOath}
          disabled={loadingSample}
        >
          {loadingSample ? (
            <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="mr-2 h-3.5 w-3.5" />
          )}
          Load live devnet oath
        </Button>
      </div>

      <form onSubmit={runVerify} className="grid gap-4 md:grid-cols-12">
        <div className="space-y-1.5 md:col-span-6">
          <label className="font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
            Oath PDA (devnet)
          </label>
          <Input
            value={oathPda}
            onChange={(e) => setOathPda(e.target.value)}
            placeholder="Paste any Solana devnet Oath PDA…"
            className="font-mono text-xs"
          />
        </div>

        <div className="space-y-1.5 md:col-span-6">
          <div className="flex items-center justify-between">
            <label className="font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
              Recipient Pubkey
            </label>
            <button
              type="button"
              onClick={() => setRecipient(ATTACKER_EXAMPLE)}
              className="font-mono text-[10px] uppercase tracking-[0.18em] text-rose-400 hover:underline"
            >
              Use rogue address
            </button>
          </div>
          <Input
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            placeholder="Whitelisted or attacker pubkey…"
            className="font-mono text-xs"
          />
        </div>

        <div className="space-y-1.5 md:col-span-5">
          <label className="font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
            Action Type
          </label>
          <select
            value={actionType}
            onChange={(e) => setActionType(e.target.value as ActionType)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
          >
            {ACTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5 md:col-span-4">
          <label className="font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
            Amount (USDC)
          </label>
          <Input
            type="number"
            min="0"
            step="1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="font-mono text-xs"
          />
        </div>

        <div className="flex items-end md:col-span-3">
          <Button
            type="submit"
            className="w-full"
            disabled={loading || !oathPda.trim() || !recipient.trim()}
          >
            {loading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : null}
            Verify on-chain
          </Button>
        </div>
      </form>

      {verdict ? (
        <div
          className={`rounded-xl border p-4 font-mono text-xs ${
            verdict.allowed
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/40 bg-rose-500/10 text-rose-200"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold uppercase tracking-[0.18em]">
              {verdict.allowed ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-rose-400" />
              )}
              <span>
                {verdict.allowed
                  ? "ALLOWED — IN SCOPE"
                  : `DENIED · ${verdict.code ?? "ERROR"}`}
              </span>
            </div>
            {verdict.oath_status ? (
              <Badge variant="outline" className="font-mono text-[10px]">
                status: {verdict.oath_status}
              </Badge>
            ) : null}
          </div>
          <p className="mt-2 text-xs opacity-90">
            {verdict.allowed
              ? `Action satisfies live Solana state. Remaining budget after execution: $${Number(verdict.remaining_budget_usdc ?? 0).toFixed(2)} USDC.`
              : verdict.reason ?? verdict.error ?? "Verification rejected."}
          </p>
        </div>
      ) : null}
    </section>
  );
}
