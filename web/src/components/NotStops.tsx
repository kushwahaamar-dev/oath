/** What Oath does not stop. Shown on the home page and in the docs. */
export function NotStops({
  agentHoldsSol = false,
}: {
  agentHoldsSol?: boolean;
}) {
  return (
    <ul className="plain-list">
      <li>
        An agent can still waste the budget at a shop you listed. The program
        limits where the money goes and how much, not whether it was a good buy.
      </li>
      <li>
        The website name in a payment is the agent&apos;s word. The chain cannot
        see which site a payment is for, so the list of recipients is what
        protects the money.
      </li>
      <li>
        The judge, one key named in the program&apos;s settings, can award part
        of an agent&apos;s deposit to the owner. If the agent&apos;s account
        cannot take the rest back, the owner gets all of it. You have to trust
        that key. It can never take the deposit for itself or touch the purse.
      </li>
      <li>
        A shop has to accept this kind of payment. It is a standard x402 payment
        made through a program, and the shop&apos;s x402 library has to be set
        to allow that.
      </li>
      {agentHoldsSol ? (
        <li>
          Whatever else the agent&apos;s key holds is not covered. Here it holds
          a little devnet SOL to pay rent, and anyone with the key can take it.
        </li>
      ) : null}
      <li>The program has not been audited.</li>
      <li>It runs on devnet only, with test money.</li>
    </ul>
  );
}
