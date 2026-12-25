import styles from "./HowItWorks.module.css";

/** Who holds what: the owner and the agent both point at the program. */
export function HowItWorks({ approved }: { approved?: string }) {
  return (
    <figure className={styles.figure}>
      <svg
        className={styles.diagram}
        viewBox="0 0 900 110"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <marker
            id="arrow-owner"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            orient="auto"
          >
            <path d="M0 0 10 5 0 10z" className={styles.headOwner} />
          </marker>
          <marker
            id="arrow-agent"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            orient="auto"
          >
            <path d="M0 0 10 5 0 10z" className={styles.headAgent} />
          </marker>
        </defs>
        <line
          x1="176"
          y1="62"
          x2="408"
          y2="62"
          className={styles.lineOwner}
          markerEnd="url(#arrow-owner)"
        />
        <line
          x1="724"
          y1="62"
          x2="492"
          y2="62"
          className={styles.lineAgent}
          markerEnd="url(#arrow-agent)"
        />
        <text x="292" y="46" textAnchor="middle" className={styles.label}>
          approves a set amount
        </text>
        <text x="608" y="46" textAnchor="middle" className={styles.label}>
          asks to pay
        </text>
        <circle cx="150" cy="62" r="24" className={styles.node} />
        <circle cx="450" cy="62" r="40" className={styles.node} />
        <circle cx="750" cy="62" r="24" className={styles.node} />
      </svg>
      <ol className={styles.parties}>
        <li className={styles.party}>
          <h3>You own the purse</h3>
          <p>
            The purse is an ordinary token account in your name. You approve the
            oath to spend {approved ? `up to ${approved}` : "a set amount"} from
            it, and you can end the oath and take every coin back yourself, with
            no help from the program.
          </p>
        </li>
        <li className={styles.party}>
          <h3>The program decides</h3>
          <p>
            It checks the oath: who may be paid, how much each time, how much in
            total, until when. If everything fits it moves the money. If not, it
            refuses and the purse is untouched.
          </p>
        </li>
        <li className={styles.party}>
          <h3>The agent only asks</h3>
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
