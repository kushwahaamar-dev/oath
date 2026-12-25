import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { PublicKey, Signer } from "@solana/web3.js";

import type { OathClient } from "./client.js";
import { errorCodeIn } from "./guard.js";
import { OATH_IDL } from "./idl.js";
import { DomainMerkleTree } from "./merkle.js";
import { verifyActionScope } from "./scope.js";
import type {
  DelegationLinkView,
  OathAccountView,
  OathErrorCode,
  OathStatus,
  PurseView,
} from "./types.js";

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** 12_500_000n as "$12.50". Amounts with digits below a cent keep them. */
export function formatUsdc(amount: bigint): string {
  const whole = amount / 1_000_000n;
  const fraction = (amount % 1_000_000n).toString().padStart(6, "0");
  return `$${whole}.${fraction.replace(/0+$/, "").padEnd(2, "0")}`;
}

/** The oath's status, except that an oath past its end date is never "Active". */
export function statusAt(
  oath: Pick<OathAccountView, "status" | "expiry">,
  now: number = nowSeconds(),
): OathStatus {
  return oath.status === "Active" && now >= oath.expiry
    ? "Expired"
    : oath.status;
}

/** An oath, the oaths above it, and the purse it spends from. */
export interface Spending {
  oath: OathAccountView;
  /** Links from this oath up to its root. Empty for a root oath. */
  chain: DelegationLinkView[];
  /** The oaths above this one, nearest first. */
  above: OathAccountView[];
  purse: PurseView | null;
  now: number;
}

export async function loadSpending(
  client: OathClient,
  oathPda: PublicKey,
  now: number = nowSeconds(),
): Promise<Spending> {
  const oath = await client.fetchOath(oathPda);
  if (!oath) {
    throw new Error(`There is no oath at ${oathPda.toBase58()} on this chain.`);
  }
  const chain = await client.fetchChain(oathPda);
  const above: OathAccountView[] = [];
  for (const link of chain) {
    const parent = await client.fetchOath(link.parentOath);
    if (!parent) throw new Error("An oath above this one cannot be read.");
    above.push(parent);
  }
  const root = above.at(-1) ?? oath;
  return {
    oath,
    chain,
    above,
    purse: await client.fetchPurse(root.user, root.oathPda),
    now,
  };
}

/** True while this oath and every oath above it can still act. */
export function isLive({ oath, above, now }: Spending): boolean {
  return [oath, ...above].every((o) => statusAt(o, now) === "Active");
}

/** The most that can be paid now: the budget left, held back by what the purse can give. */
export function spendable(spending: Spending): bigint {
  const { oath, purse } = spending;
  if (!isLive(spending) || !purse) return 0n;
  return [oath.spendCap - oath.spent, purse.balance, purse.approved].reduce(
    (a, b) => (b < a ? b : a),
  );
}

export interface Payment {
  recipient: PublicKey;
  amount: bigint;
  /** The website being paid, when there is one. */
  domain?: string;
}

type RefusalCode = OathErrorCode | "PurseTooLow";

export type Verdict =
  | { allowed: true; remaining: bigint }
  | { allowed: false; code: RefusalCode; message: string };

/** "2027-01-05 14:30 UTC". An end date the chain holds but a calendar cannot show is said so. */
export function formatTime(unix: number): string {
  const date = new Date(unix * 1000);
  return Number.isNaN(date.getTime())
    ? "a date too far away to show"
    : date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

/** A sentence for a refusal, in dollars instead of millionths. */
export function refusalMessage(
  code: RefusalCode,
  oath: OathAccountView,
  payment: Payment,
): string {
  const { amount } = payment;
  switch (code) {
    case "PerTxCapExceeded":
      return `${formatUsdc(amount)} is more than ${formatUsdc(oath.perTxCap)} per payment.`;
    case "SpendCapExceeded":
      return `${formatUsdc(amount)} would take the total to ${formatUsdc(oath.spent + amount)}, over the ${formatUsdc(oath.spendCap)} limit (${formatUsdc(oath.spent)} already spent).`;
    case "RecipientNotAllowed":
      return `${payment.recipient.toBase58()} is not one of the recipients this oath lists.`;
    case "OathExpired":
      return `The oath ended on ${formatTime(oath.expiry)}.`;
    case "OathNotActive":
      return `The oath is ${statusAt(oath).toLowerCase()}, not active.`;
    case "ParentOathInactive":
      return "An oath above this one has ended, so this one has stopped too.";
    case "InvalidDomainProof":
      return payment.domain
        ? `${payment.domain} is not one of the websites this oath lists.`
        : "This oath limits websites, so a payment has to name one.";
    case "UnauthorizedActionType":
      return "This oath does not allow payments.";
    case "ZeroAmount":
      return "The amount has to be more than zero.";
    case "PurseNotApproved":
      return "The owner has not approved this oath to spend from the purse, or the approval is used up.";
    case "PurseTooLow":
      return `The purse holds less than ${formatUsdc(amount)}.`;
    default:
      return (
        OATH_IDL.errors.find((e) => e.name.toLowerCase() === code.toLowerCase())
          ?.msg ?? code
      );
  }
}

/** The proof that a website is on the list, or none when it is not. The oath then decides whether a proof was needed. */
function websiteProof(payment: Payment, websites?: readonly string[]) {
  if (!payment.domain || !websites?.length) return undefined;
  try {
    return new DomainMerkleTree(websites).getProof(payment.domain);
  } catch {
    return undefined;
  }
}

/**
 * Would the program allow this payment right now? It makes the program's own
 * checks, and also looks at the purse and at every oath above this one.
 */
export function checkPayment(
  spending: Spending,
  payment: Payment,
  websites?: readonly string[],
): Verdict {
  const { oath, above, purse, now } = spending;
  const refuse = (code: RefusalCode): Verdict => ({
    allowed: false,
    code,
    message: refusalMessage(code, oath, payment),
  });

  // The program's own order: this oath's limits, then the oaths above it, then the purse.
  const scope = verifyActionScope(
    oath,
    {
      actionType: "Payment",
      ...payment,
      merkleProof: websiteProof(payment, websites),
    },
    now,
  );
  if (!scope.allowed) return refuse(scope.code);
  if (above.some((o) => statusAt(o, now) !== "Active")) {
    return refuse("ParentOathInactive");
  }

  if (!purse || purse.approved < payment.amount) {
    return refuse("PurseNotApproved");
  }
  if (purse.balance < payment.amount) return refuse("PurseTooLow");
  return { allowed: true, remaining: scope.remainingBudgetAfter };
}

/** A payment was turned down, by the local check or by the program itself. */
export class PaymentRefused extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
    readonly by: "check" | "program",
  ) {
    super(message);
    this.name = "PaymentRefused";
  }
}

/**
 * Pay from the purse as the agent. Unless `skipCheck` is set, a payment the
 * oath would refuse is turned down here and nothing is sent. With it set the
 * program makes the decision, which is how to watch it refuse.
 */
export async function payFromPurse(params: {
  client: OathClient;
  agent: Signer;
  spending: Spending;
  payment: Payment;
  websites?: readonly string[];
  skipCheck?: boolean;
}): Promise<{ signature: string }> {
  const { client, agent, spending, payment, websites } = params;
  const { oath, chain, purse } = spending;
  if (!params.skipCheck) {
    const verdict = checkPayment(spending, payment, websites);
    if (!verdict.allowed) {
      throw new PaymentRefused(verdict.code, verdict.message, "check");
    }
  }
  if (!purse) throw new Error("This oath has no purse to pay from.");

  const recipientToken = getAssociatedTokenAddressSync(
    purse.mint,
    payment.recipient,
    true,
  );
  if (!(await client.connection.getAccountInfo(recipientToken))) {
    throw new Error(
      `${payment.recipient.toBase58()} has no account for this money yet, so nothing can be sent to it.`,
    );
  }

  const ix = await client.buildPayIx({
    agent: agent.publicKey,
    oath: oath.oathPda,
    purse: purse.address,
    mint: purse.mint,
    recipient: payment.recipient,
    amount: payment.amount,
    domain: payment.domain,
    merkleProof: websiteProof(payment, websites),
    chain,
  });
  try {
    return { signature: await client.send([ix], [agent]) };
  } catch (err) {
    const logs = (err as { logs?: string[] }).logs ?? [];
    const text = [
      err instanceof Error ? err.message : String(err),
      ...logs,
    ].join("\n");
    // The token program says the same thing for an approval that is used up and for a purse that is too low.
    const code =
      errorCodeIn(text) ??
      (/Tokenkeg\S+ failed: custom program error: 0x1\b/.test(text)
        ? purse.approved < payment.amount
          ? "PurseNotApproved"
          : "PurseTooLow"
        : undefined);
    if (!code) throw err;
    throw new PaymentRefused(
      code,
      refusalMessage(code, oath, payment),
      "program",
    );
  }
}
