import styles from "./HowItWorks.module.css";

/** Who holds what: one line with three parties on it. */
export function HowItWorks({ approved }: { approved?: string }) {
  return (
    <figure className={styles.figure}>
      <ol className={styles.parties}>
        <li className={styles.party} data-side="owner">
          <h3>You own the purse</h3>
          <div className={styles.rail} aria-hidden="true">
            <span className={styles.dot} />
            <span className={styles.label}>approves a set amount</span>
          </div>
          <p>
            The purse is an ordinary token account in your name. You approve the
            oath to spend {approved ? `up to ${approved}` : "a set amount"} from
            it, and you can end the oath and take every coin back yourself, with
            no help from the program.
          </p>
        </li>
        <li className={styles.party} data-side="program">
          <h3>The program pays or refuses</h3>
          <div className={styles.rail} aria-hidden="true">
            <span className={styles.dot} />
          </div>
          <p>
            It checks the oath: who may be paid, how much each time, how much in
            total, until when. If everything fits it moves the money. If not, it
            refuses and the purse is untouched.
          </p>
        </li>
        <li className={styles.party} data-side="agent">
          <h3>The agent holds a key that can only ask</h3>
          <div className={styles.rail} aria-hidden="true">
            <span className={styles.dot} />
            <span className={styles.label}>asks to pay</span>
          </div>
          <p>
            It signs a request to pay. It is neither the owner nor the delegate
            of the purse, so it has no other way to move money. Its wallet can
            be empty, because someone else pays the network fee.
          </p>
        </li>
      </ol>
      <figcaption className="visually-hidden">
        The owner approves the oath, the agent sends requests, and the program
        decides.
      </figcaption>
    </figure>
  );
}
