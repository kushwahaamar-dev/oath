import {
  formatUsdc,
  type OathTermsInput,
  oathTerms,
  derivePurse,
} from "@oath-protocol/sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Keypair,
  LAMPORTS_PER_SOL,
  type PublicKey,
  SystemProgram,
} from "@solana/web3.js";
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  clusterOf,
  keyFolder,
  MCP_SERVER,
  readKeypair,
  type Session,
  USDC_MINT,
  writeKeypair,
} from "../context.js";
import {
  address,
  money,
  type Parsed,
  days,
  positive,
  str,
  strings,
  UsageError,
} from "../options.js";
import { type Result, when } from "../render.js";
import { sentence } from "../sentence.js";

export const NEW_OPTIONS = {
  pay: { type: "string", multiple: true },
  budget: { type: "string" },
  each: { type: "string" },
  days: { type: "string" },
  website: { type: "string", multiple: true },
  "allow-helpers": { type: "boolean" },
  "agent-key": { type: "string" },
  mint: { type: "string" },
  "test-dollars": { type: "boolean" },
  stake: { type: "string" },
} as const;

/** The agent pays network fees from its own balance, so it gets a little for them. */
const FEE_RESERVE_LAMPORTS = 5_000_000n;
const RECIPIENTS_PER_TX = 5;
/** Test dollars minted per dollar of budget, so there is some left over for `oath add`. */
const TEST_DOLLAR_MULTIPLE = 10n;

const need = (parsed: Parsed, name: string) => {
  const value = str(parsed.values[name]);
  if (value === undefined) {
    throw new UsageError(`--${name} is required. Run "oath new --help".`);
  }
  return value;
};

async function chooseMint(
  session: Session,
  parsed: Parsed,
  owner: Keypair,
  budget: bigint,
): Promise<PublicKey> {
  const given = str(parsed.values.mint);
  const test = parsed.values["test-dollars"] === true;
  if (given && test) {
    throw new UsageError("Use either --mint or --test-dollars, not both.");
  }
  const cluster = await clusterOf(session.connection);
  if (given) return address(given, "--mint");
  if (test) {
    if (cluster === "mainnet") {
      throw new UsageError(
        "--test-dollars makes pretend money, so it only works on devnet or a local chain.",
      );
    }
    const mint = await createMint(
      session.connection,
      owner,
      owner.publicKey,
      null,
      6,
    );
    const wallet = getAssociatedTokenAddressSync(mint, owner.publicKey);
    await session.client.send(
      [
        createAssociatedTokenAccountIdempotentInstruction(
          owner.publicKey,
          wallet,
          owner.publicKey,
          mint,
        ),
        createMintToInstruction(
          mint,
          wallet,
          owner.publicKey,
          budget * TEST_DOLLAR_MULTIPLE,
        ),
      ],
      [owner],
    );
    return mint;
  }
  if (cluster === "other") {
    throw new UsageError(
      "On this chain there is no standard USDC. Give --mint <address>, or --test-dollars to make some.",
    );
  }
  return USDC_MINT[cluster];
}

export async function newOath(
  session: Session,
  parsed: Parsed,
): Promise<Result> {
  const { values } = parsed;
  const recipients = strings(values.pay).map((a) => address(a, "--pay"));
  if (recipients.length === 0) {
    throw new UsageError(
      "--pay is required: the address the agent may pay. Repeat it for more.",
    );
  }
  if (new Set(recipients.map(String)).size !== recipients.length) {
    throw new UsageError("--pay lists the same address twice.");
  }
  const budget = money(need(parsed, "budget"), "--budget");
  const each = money(need(parsed, "each"), "--each");
  const lasts = days(need(parsed, "days"), "--days");
  if (each > budget) {
    throw new UsageError(
      `--each (${formatUsdc(each)}) cannot be more than --budget (${formatUsdc(budget)}).`,
    );
  }
  const stakeText = str(values.stake) ?? "0.01";
  const stakeSol = positive(stakeText, "--stake");
  const stake = BigInt(Math.round(stakeSol * LAMPORTS_PER_SOL));
  // Solana refuses to open an account that holds less than this.
  const least = await session.connection.getMinimumBalanceForRentExemption(0);
  if (stake < BigInt(least)) {
    throw new UsageError(
      `--stake must be at least ${least / LAMPORTS_PER_SOL} SOL.`,
    );
  }
  const websites = strings(values.website);
  const helpers = values["allow-helpers"] === true;

  const owner = session.owner();
  const agentPath =
    str(values["agent-key"]) ??
    join(keyFolder(session.deps), `agent-${Date.now()}.json`);
  const agent = existsSync(agentPath)
    ? readKeypair(agentPath, "agent key file")
    : Keypair.generate();

  if (agent.publicKey.equals(owner.publicKey)) {
    throw new UsageError(
      "--agent-key is your own wallet key. The agent needs a key of its own, or it could spend everything in your wallet. Leave --agent-key out and one is made for you.",
    );
  }

  const needed = stake + FEE_RESERVE_LAMPORTS + 10_000_000n;
  const balance = BigInt(await session.connection.getBalance(owner.publicKey));
  if (balance < needed) {
    throw new UsageError(
      `Your wallet ${owner.publicKey.toBase58()} holds ${Number(balance) / LAMPORTS_PER_SOL} SOL. Opening an oath needs about ${Number(needed) / LAMPORTS_PER_SOL} SOL for the agent's stake, fees and rent.`,
    );
  }

  const terms: OathTermsInput = {
    purpose: "Pay the listed recipients",
    recipients,
    spendCap: budget,
    perTxCap: each,
    stakeLamports: stake,
    expiry: session.deps.now() + Math.round(lasts * 86_400),
    actionTypes: helpers ? ["Payment", "Delegate"] : ["Payment"],
    websites,
  };

  const mint = await chooseMint(session, parsed, owner, budget);
  const wallet = getAssociatedTokenAddressSync(mint, owner.publicKey);
  const held = await session.connection
    .getTokenAccountBalance(wallet)
    .then((r) => BigInt(r.value.amount))
    .catch(() => 0n);
  if (held < budget) {
    throw new UsageError(
      `Your wallet holds ${formatUsdc(held)} of ${mint.toBase58()}, less than the ${formatUsdc(budget)} budget.`,
    );
  }

  if (!existsSync(agentPath)) writeKeypair(agentPath, agent);

  const { ix, oath } = await session.client.buildCreateOathIx({
    user: owner.publicKey,
    agent: agent.publicKey,
    // The time in milliseconds, which is what the program wants.
    oathId: BigInt(session.deps.now() * 1000 + (Date.now() % 1000)),
    terms: oathTerms(terms),
  });
  const signatures = [
    await session.client.send(
      [
        SystemProgram.transfer({
          fromPubkey: owner.publicKey,
          toPubkey: agent.publicKey,
          lamports: stake + FEE_RESERVE_LAMPORTS,
        }),
        ix,
      ],
      [owner, agent],
    ),
  ];

  try {
    // The recipients need token accounts before they can be paid.
    const accounts = recipients.map((r) =>
      createAssociatedTokenAccountIdempotentInstruction(
        owner.publicKey,
        getAssociatedTokenAddressSync(mint, r, true),
        r,
        mint,
      ),
    );
    for (let i = 0; i < accounts.length; i += RECIPIENTS_PER_TX) {
      signatures.push(
        await session.client.send(accounts.slice(i, i + RECIPIENTS_PER_TX), [
          owner,
        ]),
      );
    }
    signatures.push(
      await session.client.send(
        await session.client.buildFundPurseIxs({
          user: owner.publicKey,
          oath,
          mint,
          amount: budget,
        }),
        [owner],
      ),
    );
  } catch (err) {
    throw new UsageError(
      `${sentence(err, session.url)}\nThe oath ${oath.toBase58()} was opened but is not fully set up. Run "oath end ${oath.toBase58()}" to take the stake and money back.`,
    );
  }

  const purse = derivePurse(owner.publicKey, oath);
  const env: Record<string, string> = {
    OATH_ADDRESS: oath.toBase58(),
    OATH_AGENT_KEY: agentPath,
    SOLANA_RPC_URL: session.url,
    ...(websites.length ? { OATH_WEBSITES: websites.join(",") } : {}),
  };
  const mcp = {
    mcpServers: { oath: { command: "npx", args: ["-y", MCP_SERVER], env } },
  };

  const data = {
    oath: oath.toBase58(),
    owner: owner.publicKey.toBase58(),
    agent: agent.publicKey.toBase58(),
    agentKeyFile: agentPath,
    purse: purse.toBase58(),
    mint: mint.toBase58(),
    recipients: recipients.map((r) => r.toBase58()),
    websites,
    budget,
    each,
    expiry: terms.expiry,
    helpersAllowed: helpers,
    transactions: signatures,
    mcp,
  };
  const text = [
    `Oath ${oath.toBase58()} is open.`,
    `  The agent may pay: ${recipients.map((r) => r.toBase58()).join(", ")}`,
    `  Up to ${formatUsdc(each)} a payment and ${formatUsdc(budget)} in all, until ${when(terms.expiry!)}`,
    websites.length
      ? `  Only these websites: ${websites.join(", ")}`
      : "  Any website",
    `  ${helpers ? "The agent may hire sub-agents" : "The agent may not hire sub-agents"}`,
    `  Purse ${purse.toBase58()} holds ${formatUsdc(budget)} of ${mint.toBase58()}, and is still yours`,
    `  Agent ${agent.publicKey.toBase58()}, key file ${agentPath}`,
    "",
    "To give an MCP client (Claude Code, Claude Desktop, Cursor) this oath, add to its configuration:",
    JSON.stringify(mcp, null, 2),
    "",
    `To take the money back at any time: oath end ${oath.toBase58()}`,
  ].join("\n");
  return { data, text };
}
