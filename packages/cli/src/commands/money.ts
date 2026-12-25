import {
  errorCodeIn,
  formatUsdc,
  isLive,
  loadSpending,
  type Spending,
} from "@oath-protocol/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import type { Keypair } from "@solana/web3.js";

import type { Session } from "../context.js";
import {
  address,
  money,
  type Parsed,
  positive,
  str,
  strings,
  UsageError,
} from "../options.js";
import { type Result, when } from "../render.js";

export const RAISE_OPTIONS = {
  budget: { type: "string" },
  each: { type: "string" },
  days: { type: "string" },
  pay: { type: "string", multiple: true },
} as const;

/** Load a root oath that `owner` created. */
async function ownedRootOath(
  session: Session,
  value: string,
  owner: Keypair,
): Promise<Spending> {
  const spending = await loadSpending(
    session.client,
    address(value, "The oath"),
    session.deps.now(),
  );
  if (!spending.oath.user.equals(owner.publicKey)) {
    throw new UsageError(
      `This oath belongs to ${spending.oath.user.toBase58()}, not to the key ${owner.publicKey.toBase58()}.`,
    );
  }
  if (spending.above.length > 0) {
    throw new UsageError(
      "This is a sub-oath. Its limits come from the oath above it.",
    );
  }
  return spending;
}

export async function add(session: Session, parsed: Parsed): Promise<Result> {
  const owner = session.owner();
  const amount = money(parsed.positionals[1]!, "The amount");
  const spending = await ownedRootOath(session, parsed.positionals[0]!, owner);
  const { oath, purse } = spending;
  if (!isLive(spending)) {
    throw new UsageError(
      "This oath has ended. Use oath end to take the money back, or oath new to start another.",
    );
  }
  if (!purse) {
    throw new UsageError(
      "This oath has no purse any more. Start a new oath with oath new.",
    );
  }
  const held = await session.connection
    .getTokenAccountBalance(
      getAssociatedTokenAddressSync(purse.mint, owner.publicKey),
    )
    .then((r) => BigInt(r.value.amount))
    .catch(() => 0n);
  if (held < amount) {
    throw new UsageError(
      `Your wallet holds ${formatUsdc(held)} of this money, less than the ${formatUsdc(amount)} to add.`,
    );
  }
  const signature = await session.client.send(
    await session.client.buildFundPurseIxs({
      user: owner.publicKey,
      oath: oath.oathPda,
      mint: purse.mint,
      amount,
    }),
    [owner],
  );
  const after = await session.client.fetchPurse(owner.publicKey, oath.oathPda);
  return {
    data: {
      oath: oath.oathPda.toBase58(),
      added: amount,
      balance: after?.balance,
      approved: after?.approved,
      transaction: signature,
    },
    text: `Added ${formatUsdc(amount)}. The purse now holds ${formatUsdc(after?.balance ?? 0n)}, and the oath may spend up to ${formatUsdc(after?.approved ?? 0n)} of it.\nTransaction: ${signature}`,
  };
}

export async function raise(session: Session, parsed: Parsed): Promise<Result> {
  const { values } = parsed;
  const owner = session.owner();
  const budget = values.budget && money(str(values.budget)!, "--budget");
  const each = values.each && money(str(values.each)!, "--each");
  const days = values.days ? positive(str(values.days)!, "--days") : undefined;
  const more = strings(values.pay).map((a) => address(a, "--pay"));
  if (!budget && !each && days === undefined && more.length === 0) {
    throw new UsageError(
      'Say what to raise: --budget, --each, --days or --pay. Run "oath raise --help".',
    );
  }
  const spending = await ownedRootOath(session, parsed.positionals[0]!, owner);
  if (!isLive(spending)) {
    throw new UsageError(
      "This oath has ended, so its limits cannot be raised.",
    );
  }
  const { oath } = spending;
  if (budget && budget <= oath.spendCap) {
    throw new UsageError(
      `--budget ${formatUsdc(budget)} is not more than the current ${formatUsdc(oath.spendCap)}. A limit can only be raised.`,
    );
  }
  if (each && each <= oath.perTxCap) {
    throw new UsageError(
      `--each ${formatUsdc(each)} is not more than the current ${formatUsdc(oath.perTxCap)}. A limit can only be raised.`,
    );
  }
  const expiry =
    days === undefined
      ? undefined
      : session.deps.now() + Math.round(days * 86_400);
  if (expiry !== undefined && expiry <= oath.expiry) {
    throw new UsageError(
      `--days ${days} would end the oath before ${when(oath.expiry)}, when it ends now. An end date can only be moved later.`,
    );
  }
  const listed = more.filter((r) =>
    oath.allowedRecipients.some((o) => o.equals(r)),
  );
  if (listed.length) {
    throw new UsageError(`${listed[0]!.toBase58()} is already on the list.`);
  }

  const signature = await session.client.send(
    [
      await session.client.buildExtendOathIx({
        user: owner.publicKey,
        oath: oath.oathPda,
        newExpiry: expiry,
        newSpendCap: budget || undefined,
        newPerTxCap: each || undefined,
        additionalRecipients: more,
      }),
    ],
    [owner],
  );
  const raised = await session.client.fetchOath(oath.oathPda);
  const text = [
    `Raised. The oath now allows ${formatUsdc(raised!.perTxCap)} a payment and ${formatUsdc(raised!.spendCap)} in all, until ${when(raised!.expiry)}.`,
    ...(budget
      ? [
          `If the purse holds less than the new budget, put more in with: oath add ${oath.oathPda.toBase58()} <dollars>`,
        ]
      : []),
    ...(more.length
      ? ["New recipients need a token account before they can be paid."]
      : []),
    `Transaction: ${signature}`,
  ].join("\n");
  return {
    data: {
      oath: oath.oathPda.toBase58(),
      budget: raised!.spendCap,
      each: raised!.perTxCap,
      expiry: raised!.expiry,
      transaction: signature,
    },
    text,
  };
}

/** Why a transaction failed, in a sentence. */
const reason = (err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  return errorCodeIn(message) ?? message.split("\n")[0]!;
};

export async function end(session: Session, parsed: Parsed): Promise<Result> {
  const owner = session.owner();
  const { oath, purse } = await ownedRootOath(
    session,
    parsed.positionals[0]!,
    owner,
  );
  const wasActive = oath.status === "Active";

  const closePurse = async () => [
    createAssociatedTokenAccountIdempotentInstruction(
      owner.publicKey,
      getAssociatedTokenAddressSync(purse!.mint, owner.publicKey),
      owner.publicKey,
      purse!.mint,
    ),
    ...(await session.client.buildClosePurseIxs({
      user: owner.publicKey,
      oath: oath.oathPda,
    })),
  ];

  const problems: string[] = [];
  let ended = !wasActive;
  let returned = purse === null;
  let signature: string | undefined;

  if (wasActive) {
    try {
      signature = await session.client.send(
        [
          await session.client.buildRevokeOathIx(oath),
          ...(purse ? await closePurse() : []),
        ],
        [owner],
      );
      ended = true;
      returned = true;
    } catch (err) {
      problems.push(`Ending the oath did not go through (${reason(err)}).`);
    }
  }
  if (!returned) {
    try {
      signature = await session.client.send(await closePurse(), [owner]);
      returned = true;
    } catch (err) {
      problems.push(
        `Taking the money back did not go through (${reason(err)}).`,
      );
    }
  }

  const lines = [
    ...(wasActive
      ? [
          ended
            ? `Ended oath ${oath.oathPda.toBase58()}.`
            : "The oath is still active.",
        ]
      : ["The oath had already ended."]),
    purse
      ? returned
        ? `Took back ${formatUsdc(purse.balance)} to your wallet and closed the purse.`
        : "The money is still in the purse."
      : "There was no purse, so no money to take back.",
    ...problems,
    ...(signature ? [`Transaction: ${signature}`] : []),
  ];
  if (!ended || !returned) throw new UsageError(lines.join("\n"));
  return {
    data: {
      oath: oath.oathPda.toBase58(),
      ended,
      returned: purse?.balance ?? 0n,
      transaction: signature ?? null,
    },
    text: lines.join("\n"),
  };
}
