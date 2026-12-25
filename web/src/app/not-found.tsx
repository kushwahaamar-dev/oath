import Link from "next/link";

import { Note } from "@/components/Note";
import { challenge } from "@/lib/challenge";

import styles from "./not-found.module.css";

export default function NotFound() {
  return (
    <section className={styles.page}>
      <h1>There is no oath here.</h1>
      <div className={styles.void}>
        <Note
          address="11111111111111111111111111111111"
          status="Void"
          amount="$0"
          caption="Nothing is promised at this address."
        />
      </div>
      <p>
        Either the address is not an oath on devnet, or it was never created.
        Oath addresses are 43 or 44 characters. Check that the address was
        copied whole, and that you are looking at devnet.
      </p>
      <form action="/oath/go" method="get" className={styles.form}>
        <label>
          Look up an oath by address
          <input
            name="address"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </label>
        <button type="submit">Look it up</button>
      </form>
      <p>
        {challenge ? (
          <>
            To see one that exists, open{" "}
            <Link href={`/oath/${challenge.oath}`}>
              the oath guarding the money on the home page
            </Link>
            .
          </>
        ) : (
          <>
            Go back to <Link href="/">the home page</Link>.
          </>
        )}
      </p>
    </section>
  );
}
