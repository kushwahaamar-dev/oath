import {
  formatUsdc,
  loadSpending,
  type OathAccountView,
  isLive,
  statusAt,
} from "@oath-protocol/sdk";

import type { Session } from "../context.js";
import { address, type Parsed, str } from "../options.js";
import { describeStatus, type Result, table, when } from "../render.js";

const noLimit = (oath: OathAccountView) =>
  oath.allowedDomainsHash.every((b) => b === 0);

export async function show(session: Session, parsed: Parsed): Promise<Result> {
  const now = session.deps.now();
  const spending = await loadSpending(
    session.client,
    address(parsed.positionals[0]!, "The oath"),
    now,
  );
  const { oath, purse, above } = spending;
  const links = await session.client.fetchAllDelegationLinks();
  const below = links.filter((l) => l.parentOath.equals(oath.oathPda));
  const status = describeStatus(oath, now, spending);
  const left = oath.spendCap - oath.spent;

  const data = {
    oath: oath.oathPda.toBase58(),
    status: statusAt(oath, now),
    stopped: statusAt(oath, now) === "Active" && !isLive(spending),
    description: status,
    owner: oath.user.toBase58(),
    agent: oath.agent.toBase58(),
    subOathOf: above[0]?.oathPda.toBase58() ?? null,
    eachPayment: oath.perTxCap,
    budget: oath.spendCap,
    spent: oath.spent,
    left,
    expiry: oath.expiry,
    recipients: oath.allowedRecipients.map((r) => r.toBase58()),
    actions: oath.allowedActionTypes,
    websitesLimited: !noLimit(oath),
    stakeLamports: oath.stakeAmount,
    purse: purse && {
      address: purse.address.toBase58(),
      mint: purse.mint.toBase58(),
      balance: purse.balance,
      approved: purse.approved,
    },
    subOaths: below.map((l) => l.childOath.toBase58()),
  };
  const text = [
    `Oath ${data.oath}`,
    `  Status:    ${status}`,
    `  Owner:     ${data.owner}`,
    `  Agent:     ${data.agent}`,
    ...(data.subOathOf ? [`  Sub-oath of ${data.subOathOf}`] : []),
    `  Limits:    ${formatUsdc(oath.perTxCap)} a payment, ${formatUsdc(oath.spendCap)} in all, until ${when(oath.expiry)}`,
    `  Spent:     ${formatUsdc(oath.spent)}, ${formatUsdc(left)} left`,
    `  Can pay:   ${data.recipients.join(", ")}`,
    `  Websites:  ${noLimit(oath) ? "any" : "a limited list"}`,
    `  Actions:   ${oath.allowedActionTypes.join(", ")}`,
    `  Purse:     ${purse ? `${purse.address.toBase58()} holds ${formatUsdc(purse.balance)}, approved for ${formatUsdc(purse.approved)}` : "none"}`,
    `  Stake:     ${Number(oath.stakeAmount) / 1e9} SOL`,
    `  Sub-oaths: ${below.length}`,
  ].join("\n");
  return { data, text };
}

export async function list(session: Session, parsed: Parsed): Promise<Result> {
  const now = session.deps.now();
  const user = parsed.values.user
    ? address(str(parsed.values.user)!, "--user")
    : session.owner().publicKey;
  const oaths = await session.client.fetchOathsByUser(user);
  const data = oaths.map((o) => ({
    oath: o.oathPda.toBase58(),
    status: statusAt(o, now),
    spent: o.spent,
    budget: o.spendCap,
    expiry: o.expiry,
  }));
  const text = oaths.length
    ? table([
        ["OATH", "STATUS", "SPENT", "ENDS"],
        ...oaths.map((o) => [
          o.oathPda.toBase58(),
          statusAt(o, now),
          `${formatUsdc(o.spent)} of ${formatUsdc(o.spendCap)}`,
          when(o.expiry),
        ]),
      ])
    : `${user.toBase58()} has no oaths on this chain.`;
  return { data, text };
}
