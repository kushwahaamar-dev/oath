import { RPC_URL } from "@/lib/config";

import styles from "./Unreachable.module.css";

/** Shown in place of chain data when devnet does not answer. */
export function Unreachable({ what }: { what: string }) {
  const host = new URL(RPC_URL).host;
  return (
    <div className={styles.box} role="alert">
      <p className={styles.head}>Devnet is not answering.</p>
      <p>
        This page reads {what} from {host}, and that request failed or timed
        out. Nothing is lost: the oath and the purse live on the chain, not
        here. Reload in a minute. The page also tries again by itself every few
        seconds.
      </p>
    </div>
  );
}
