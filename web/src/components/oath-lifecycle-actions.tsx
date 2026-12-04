"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { Transaction } from "@solana/web3.js";
import { Ban, CheckCircle2, Clock, Loader2, PlusCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { shortPubkey } from "@/lib/utils";

type ActionKind = "fulfill" | "extend" | "revoke" | "expire";

export function OathLifecycleActions({
  oathPda,
  userPubkey,
  isExpired,
}: {
  oathPda: string;
  userPubkey: string;
  isExpired: boolean;
}): JSX.Element {
  const { publicKey, signTransaction, connected } = useWallet();
  const { connection } = useConnection();
  const router = useRouter();
  const [busy, setBusy] = React.useState<ActionKind | null>(null);

  const isOwner =
    connected && publicKey && publicKey.toBase58() === userPubkey;

  async function runTx(kind: ActionKind): Promise<void> {
    if (!publicKey || !signTransaction) return;
    setBusy(kind);
    try {
      const endpoint = `/api/oath/${oathPda}/${kind}`;
      const payload =
        kind === "extend"
          ? { extend_hours: 2 }
          : kind === "expire"
            ? { keeper_pubkey: publicKey.toBase58() }
            : undefined;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: payload ? { "content-type": "application/json" } : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `${kind} prepare failed (${res.status})`);
      }

      const { unsigned_tx_b64, blockhash, last_valid_block_height } =
        (await res.json()) as {
          unsigned_tx_b64: string;
          blockhash: string;
          last_valid_block_height: number;
        };

      const tx = Transaction.from(Buffer.from(unsigned_tx_b64, "base64"));
      const signed = await signTransaction(tx);
      const sig = await connection.sendRawTransaction(signed.serialize(), {
        preflightCommitment: "confirmed",
      });
      await connection.confirmTransaction(
        {
          signature: sig,
          blockhash,
          lastValidBlockHeight: last_valid_block_height,
        },
        "confirmed",
      );

      const label: Record<ActionKind, string> = {
        fulfill: "Oath fulfilled — stake returned to agent",
        extend: "Oath extended by +2 hours",
        revoke: "Oath revoked — agent blocked immediately",
        expire: "Expired oath settled on-chain",
      };
      toast.success(label[kind], {
        description: `tx ${shortPubkey(sig, 6)}`,
      });
      router.refresh();
    } catch (err) {
      toast.error(`${kind} failed`, { description: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-6 py-4">
      <div className="font-ui text-sm text-muted-foreground">
        {isExpired
          ? "Window has elapsed. Any connected wallet can settle this oath permissionlessly."
          : "Only the user wallet can fulfill, extend, or revoke this oath on-chain."}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {isExpired ? (
          <Button
            variant="secondary"
            onClick={() => runTx("expire")}
            disabled={!connected || busy !== null}
            title={
              connected
                ? "Permissionlessly settle expired oath"
                : "Connect any wallet to settle"
            }
          >
            {busy === "expire" ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Clock className="mr-2 h-4 w-4" />
            )}
            {busy === "expire" ? "Settling…" : "Settle expired"}
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              onClick={() => runTx("extend")}
              disabled={!isOwner || busy !== null}
              title={
                isOwner
                  ? "Extend expiry window by 2 hours"
                  : "Connect the user wallet to extend"
              }
            >
              {busy === "extend" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <PlusCircle className="mr-2 h-4 w-4" />
              )}
              {busy === "extend" ? "Extending…" : "Extend +2h"}
            </Button>
            <Button
              variant="default"
              onClick={() => runTx("fulfill")}
              disabled={!isOwner || busy !== null}
              title={
                isOwner
                  ? "Mark oath fulfilled and return agent stake"
                  : "Connect the user wallet to fulfill"
              }
            >
              {busy === "fulfill" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              )}
              {busy === "fulfill" ? "Fulfilling…" : "Fulfill oath"}
            </Button>
            <Button
              variant="destructive"
              onClick={() => runTx("revoke")}
              disabled={!isOwner || busy !== null}
              title={
                isOwner
                  ? "Revoke this oath immediately"
                  : "Connect the user wallet to revoke"
              }
            >
              {busy === "revoke" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Ban className="mr-2 h-4 w-4" />
              )}
              {busy === "revoke" ? "Revoking…" : "Revoke"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
