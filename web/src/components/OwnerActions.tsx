"use client";

import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { useEffect, useState } from "react";

import { explorerTx } from "@/lib/config";
import type { OathFacts, OwnerAction } from "@/lib/owner-actions";
import {
  connect,
  listWallets,
  watchWallets,
  type SolanaWallet,
} from "@/lib/wallet";

import styles from "./OwnerActions.module.css";

type Result =
  | { kind: "idle" }
  | { kind: "busy"; what: string }
  | { kind: "done"; signature: string; what: string }
  | { kind: "failed"; message: string };

/** What the owner can do, with a Wallet Standard wallet. Nothing loads until they act. */
export function OwnerActions({
  facts,
  rpcUrl,
}: {
  facts: OathFacts;
  rpcUrl: string;
}) {
  const [wallets, setWallets] = useState<SolanaWallet[]>([]);
  const [session, setSession] = useState<{
    wallet: Wallet;
    account: WalletAccount;
  } | null>(null);
  const [result, setResult] = useState<Result>({ kind: "idle" });
  const [dollars, setDollars] = useState("10");
  const [perPayment, setPerPayment] = useState("");
  const [total, setTotal] = useState("");

  useEffect(() => {
    const read = () => setWallets(listWallets());
    read();
    return watchWallets(read);
  }, []);

  async function choose(wallet: Wallet) {
    setResult({ kind: "idle" });
    try {
      const [account] = await connect(wallet);
      if (!account) throw new Error("The wallet shared no account");
      setSession({ wallet, account });
    } catch (error) {
      setResult({
        kind: "failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function act(what: string, action: OwnerAction) {
    if (!session) return;
    setResult({ kind: "busy", what });
    try {
      const { runOwnerAction } = await import("@/lib/owner-actions");
      const signature = await runOwnerAction(
        rpcUrl,
        session.wallet,
        session.account,
        facts,
        action,
      );
      setResult({ kind: "done", signature, what });
    } catch (error) {
      setResult({
        kind: "failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const busy = result.kind === "busy";
  const isOwner = session?.account.address === facts.user;

  return (
    <section className={styles.panel} aria-labelledby="owner-title">
      <h2 id="owner-title">If this is your oath</h2>
      {!session ? (
        wallets.length === 0 ? (
          <p>
            No Solana wallet was found in this browser. Install one that
            supports the Wallet Standard, reload, and come back. Without a
            wallet you can still take your money back: the purse is a token
            account you own, so any tool that signs token transfers works.
          </p>
        ) : (
          <>
            <p>Connect the wallet that created the oath.</p>
            <ul className={styles.wallets}>
              {wallets.map(({ wallet, name }) => (
                <li key={name}>
                  <button type="button" onClick={() => choose(wallet)}>
                    Connect {name}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )
      ) : !isOwner ? (
        <p>
          This wallet is <code>{session.account.address}</code>, which is not
          the owner of this oath. Connect the wallet that is{" "}
          <code>{facts.user}</code>.
        </p>
      ) : (
        <div className={styles.actions}>
          <div className={styles.action}>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                act("ended the oath and took the money back", { kind: "end" })
              }
            >
              End it and take the money back
            </button>
            <p>
              Ends the oath, moves everything in the purse to your wallet and
              closes the purse.
            </p>
          </div>
          <form
            className={styles.action}
            onSubmit={(event) => {
              event.preventDefault();
              void act("added money", { kind: "add", dollars });
            }}
          >
            <label>
              Add money, in dollars
              <input
                inputMode="decimal"
                value={dollars}
                onChange={(e) => setDollars(e.target.value)}
                pattern="\d+(\.\d{1,6})?"
                required
              />
            </label>
            <button type="submit" disabled={busy}>
              Add money
            </button>
          </form>
          <form
            className={styles.action}
            onSubmit={(event) => {
              event.preventDefault();
              void act("raised the limits", {
                kind: "raise",
                perPayment: perPayment || undefined,
                total: total || undefined,
              });
            }}
          >
            <label>
              New limit per payment, in dollars
              <input
                inputMode="decimal"
                value={perPayment}
                onChange={(e) => setPerPayment(e.target.value)}
                pattern="\d+(\.\d{1,6})?"
              />
            </label>
            <label>
              New total, in dollars
              <input
                inputMode="decimal"
                value={total}
                onChange={(e) => setTotal(e.target.value)}
                pattern="\d+(\.\d{1,6})?"
              />
            </label>
            <button type="submit" disabled={busy || (!perPayment && !total)}>
              Raise a limit
            </button>
            <p>
              Limits can only go up. To lower one, end the oath and make a new
              one.
            </p>
          </form>
        </div>
      )}
      <div aria-live="polite" className={styles.result}>
        {result.kind === "busy" ? (
          <p>Waiting for your wallet and the chain.</p>
        ) : null}
        {result.kind === "done" ? (
          <p>
            Done: you {result.what}.{" "}
            <a
              href={explorerTx(result.signature)}
              target="_blank"
              rel="noreferrer"
            >
              See the transaction on Solana Explorer
            </a>
          </p>
        ) : null}
        {result.kind === "failed" ? (
          <p>That did not work: {result.message}</p>
        ) : null}
      </div>
    </section>
  );
}
