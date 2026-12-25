import {
  checkPayment,
  formatUsdc,
  loadSpending,
  type Payment,
  PaymentRefused,
  payFromPurse,
} from "@oath-protocol/sdk";
import type { Keypair } from "@solana/web3.js";

import { readKeypair, type Session } from "../context.js";
import { address, money, type Parsed, str, UsageError } from "../options.js";
import type { Result } from "../render.js";

export const PAY_OPTIONS = {
  "agent-key": { type: "string" },
  website: { type: "string" },
} as const;

function agentKey(session: Session, parsed: Parsed): Keypair {
  const path =
    str(parsed.values["agent-key"]) ?? session.deps.env.OATH_AGENT_KEY;
  if (!path) {
    throw new UsageError(
      "Give the agent's key file with --agent-key, or set OATH_AGENT_KEY.",
    );
  }
  return readKeypair(path, "agent key file");
}

function request(session: Session, parsed: Parsed) {
  const [oath, recipient, amount] = parsed.positionals as [
    string,
    string,
    string,
  ];
  const payment: Payment = {
    recipient: address(recipient, "The recipient"),
    amount: money(amount, "The amount"),
    domain: str(parsed.values.website),
  };
  const websites = session.deps.env.OATH_WEBSITES?.split(",")
    .map((w) => w.trim())
    .filter(Boolean);
  return { oath: address(oath, "The oath"), payment, websites };
}

/** The oath keeps only a fingerprint of its website list, so the CLI has to be told the list. */
function websiteHint(code: string, websites?: string[]): string {
  return code === "InvalidDomainProof" && !websites?.length
    ? " If the oath lists websites, set OATH_WEBSITES to the full list (comma-separated), because only a fingerprint of it is stored on the chain."
    : "";
}

export async function check(session: Session, parsed: Parsed): Promise<Result> {
  const { oath, payment, websites } = request(session, parsed);
  const spending = await loadSpending(session.client, oath, session.deps.now());
  const verdict = checkPayment(spending, payment, websites);
  return {
    failed: !verdict.allowed,
    data: verdict.allowed
      ? { allowed: true, remaining: verdict.remaining }
      : { allowed: false, code: verdict.code, reason: verdict.message },
    text: verdict.allowed
      ? `Allowed. ${formatUsdc(verdict.remaining)} of the budget would be left.`
      : `Not allowed: ${verdict.message}${websiteHint(verdict.code, websites)}`,
  };
}

export async function pay(session: Session, parsed: Parsed): Promise<Result> {
  const agent = agentKey(session, parsed);
  const { oath, payment, websites } = request(session, parsed);
  const spending = await loadSpending(session.client, oath, session.deps.now());
  try {
    const { signature } = await payFromPurse({
      client: session.client,
      agent,
      spending,
      payment,
      websites,
    });
    return {
      data: {
        paid: payment.amount,
        recipient: payment.recipient.toBase58(),
        transaction: signature,
      },
      text: `Paid ${formatUsdc(payment.amount)} to ${payment.recipient.toBase58()}.\nTransaction: ${signature}`,
    };
  } catch (err) {
    if (err instanceof PaymentRefused) {
      throw new UsageError(
        `${err.by === "check" ? "The oath refused this" : "The program refused this"}: ${err.message}${websiteHint(err.code, websites)}`,
      );
    }
    throw err;
  }
}
