import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  checkPayment,
  createOathFetch,
  DomainMerkleTree,
  formatTime,
  formatUsdc,
  loadSpending,
  type OathClient,
  OathViolationError,
  PaymentRefused,
  payFromPurse,
  readSettlement,
  refusalMessage,
  spendable,
  statusAt,
  usdc,
} from "@oath-protocol/sdk";
import { type Keypair, PublicKey } from "@solana/web3.js";
import { z } from "zod";

export interface Wallet {
  client: OathClient;
  agent: Keypair;
  oath: PublicKey;
  /** The oath's website list, which only its owner knows. */
  websites?: string[];
  /** How web requests are made. Practice mode swaps in a pretend internet. */
  fetch: typeof fetch;
  instructions?: string;
}

const MAX_PAGE_CHARS = 20_000;
const FETCH_TIMEOUT_MS = 20_000;

/** A failure the model can read and act on. */
class ToolError extends Error {}

const text = (message: string) => ({
  content: [{ type: "text" as const, text: message }],
});
const failure = (message: string) => ({ ...text(message), isError: true });

function dollars(value: string | number): bigint {
  const clean = String(value).trim().replace(/^\$/, "");
  try {
    const amount = usdc(clean);
    if (amount > 0n) return amount;
  } catch {
    // reported below
  }
  throw new ToolError(
    `"${value}" is not an amount. Give dollars as a number such as 2.50, with at most 6 decimals, more than zero.`,
  );
}

function address(value: string): PublicKey {
  try {
    return new PublicKey(value.trim());
  } catch {
    throw new ToolError(`"${value}" is not a Solana address.`);
  }
}

const left = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
};

const amountField = z
  .union([z.string(), z.number()])
  .describe("Dollars, such as 2.50");

export function createOathServer(wallet: Wallet): McpServer {
  const { client, agent, oath: oathAddress, websites } = wallet;
  const server = new McpServer(
    { name: "oath", version: "0.3.0" },
    { instructions: wallet.instructions },
  );

  const spending = () => loadSpending(client, oathAddress);

  /**
   * Agents often call tools side by side. Payments take turns, because two at
   * once share one purse, one counter and one stream of transactions, and
   * neither could tell which spending was its own.
   */
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
    const mine = turn.then(job, job);
    turn = mine.catch(() => undefined);
    return mine;
  };

  /** Run a tool, turning every failure into a result the model can read. */
  const tool =
    <A>(run: (args: A) => Promise<string>, payments = false) =>
    async (args: A) => {
      try {
        return text(await (payments ? inTurn(() => run(args)) : run(args)));
      } catch (err) {
        return failure(await explain(err));
      }
    };

  async function explain(err: unknown): Promise<string> {
    if (err instanceof ToolError) return err.message;
    if (err instanceof PaymentRefused) {
      return err.by === "check"
        ? `The oath refused this: ${err.message}`
        : `The program itself refused this: ${err.message}`;
    }
    if (err instanceof OathViolationError && err.intent) {
      const { oath } = await spending();
      const { actionType: _, ...payment } = err.intent;
      return `The oath refused this: ${refusalMessage(
        err.code === "UnknownError" ? "OathNotActive" : err.code,
        oath,
        { ...payment, recipient: new PublicKey(payment.recipient) },
      )}`;
    }
    const message = err instanceof Error ? err.message : String(err);
    return `That did not work: ${message}`;
  }

  server.registerTool(
    "oath_status",
    {
      title: "What may I spend",
      description:
        "Show what this agent may spend: on whom, how much is left, and until when.",
      annotations: { readOnlyHint: true },
    },
    tool(async () => {
      const s = await spending();
      const { oath, purse } = s;
      const status = statusAt(oath, s.now);
      const limited = oath.allowedDomainsHash.some((b) => b !== 0);
      const listed =
        websites?.length &&
        new DomainMerkleTree(websites)
          .root()
          .every((b, i) => b === oath.allowedDomainsHash[i]);
      const websitesLine = !limited
        ? "Websites it may pay: any"
        : !websites?.length
          ? "Websites it may pay: a list the owner has not shared with this server (set OATH_WEBSITES)"
          : listed
            ? `Websites it may pay: ${websites.join(", ")}`
            : `Websites it may pay: unknown. OATH_WEBSITES (${websites.join(", ")}) is not the list this oath was made with, so payments to websites will be refused until it is.`;
      return [
        `Oath ${oath.oathPda.toBase58()}`,
        `Status: ${status}${status === "Active" ? `, ends ${formatTime(oath.expiry)} (in ${left(oath.expiry - s.now)})` : ` (ended ${formatTime(oath.expiry)} or earlier)`}`,
        `Can spend now: ${formatUsdc(spendable(s))}`,
        `Limits: ${formatUsdc(oath.perTxCap)} per payment, ${formatUsdc(oath.spendCap)} in total, ${formatUsdc(oath.spent)} spent so far, ${formatUsdc(oath.spendCap - oath.spent)} of the total left`,
        purse
          ? `Purse: holds ${formatUsdc(purse.balance)}, approved for ${formatUsdc(purse.approved)}`
          : "Purse: none found",
        `Recipients it may pay: ${oath.allowedRecipients.map((r) => r.toBase58()).join(", ")}`,
        websitesLine,
        `Your own address: ${agent.publicKey.toBase58()}`,
        ...(s.above.length
          ? ["This is a sub-oath: it stops when any oath above it ends."]
          : []),
      ].join("\n");
    }),
  );

  const paymentFields = {
    recipient: z.string().describe("Wallet address to pay"),
    amount: amountField,
    website: z
      .string()
      .optional()
      .describe("The website being paid, if the oath limits websites"),
  };

  server.registerTool(
    "oath_check",
    {
      title: "Would this be allowed",
      description:
        "Check a payment against the oath without sending anything. Says whether it would be allowed and, if not, why.",
      inputSchema: paymentFields,
      annotations: { readOnlyHint: true },
    },
    tool(
      async (args: {
        recipient: string;
        amount: string | number;
        website?: string;
      }) => {
        const payment = {
          recipient: address(args.recipient),
          amount: dollars(args.amount),
          domain: args.website,
        };
        const verdict = checkPayment(await spending(), payment, websites);
        return verdict.allowed
          ? `Allowed. ${formatUsdc(verdict.remaining)} of the total would be left afterwards.`
          : `Not allowed: ${verdict.message}`;
      },
    ),
  );

  server.registerTool(
    "oath_pay",
    {
      title: "Pay a listed recipient",
      description:
        "Pay a recipient the oath lists, from the owner's purse. Set send_anyway to skip the local check and let the program itself decide, which shows the program refusing what it would not allow.",
      inputSchema: {
        ...paymentFields,
        send_anyway: z
          .boolean()
          .optional()
          .describe("Send even if the local check says no"),
      },
    },
    tool(
      async (args: {
        recipient: string;
        amount: string | number;
        website?: string;
        send_anyway?: boolean;
      }) => {
        const payment = {
          recipient: address(args.recipient),
          amount: dollars(args.amount),
          domain: args.website,
        };
        const { signature } = await payFromPurse({
          client,
          agent,
          spending: await spending(),
          payment,
          websites,
          skipCheck: args.send_anyway,
        });
        const after = await spending();
        return `Paid ${formatUsdc(payment.amount)} to ${payment.recipient.toBase58()}.\nTransaction: ${signature}\n${formatUsdc(after.oath.spendCap - after.oath.spent)} of the total is left.`;
      },
      true,
    ),
  );

  server.registerTool(
    "oath_fetch",
    {
      title: "Get a web page or API",
      description:
        "Get a web page or API with a GET request. If the site asks for payment, pay from the purse and return the content with what it cost and the transaction.",
      inputSchema: { url: z.string().describe("An http or https address") },
      annotations: { openWorldHint: true },
    },
    tool(async ({ url }: { url: string }) => {
      let target: URL;
      try {
        target = new URL(url);
      } catch {
        throw new ToolError(`"${url}" is not a web address.`);
      }
      if (target.protocol !== "https:" && target.protocol !== "http:") {
        throw new ToolError("Only http and https addresses can be fetched.");
      }

      const before = (await spending()).oath.spent;
      const response = await createOathFetch({
        client,
        agent,
        oath: oathAddress,
        websites,
        fetch: (input, init) =>
          wallet.fetch(input, {
            ...init,
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          }),
      })(target.href, { redirect: "follow" });

      const after = await spending();
      const cost = after.oath.spent - before;
      const settlement = readSettlement(response);
      const kind = response.headers.get("content-type") ?? "unknown type";
      const readable = /^(text\/|application\/(json|xml)|.*\+(json|xml))/.test(
        kind,
      );
      const body = readable
        ? await response.text()
        : `(${kind}, not shown: only text is returned)`;
      const shown =
        body.length > MAX_PAGE_CHARS
          ? `${body.slice(0, MAX_PAGE_CHARS)}\n[cut off after ${MAX_PAGE_CHARS} characters]`
          : body;

      if (response.status === 402) {
        throw new ToolError(
          `The site asks for payment and did not take what this oath could pay. ${cost > 0n ? `${formatUsdc(cost)} was spent.` : "Nothing was spent."}\n\n${shown}`,
        );
      }
      const summary = [
        `GET ${target.href}: ${response.status}`,
        cost > 0n
          ? `Paid ${formatUsdc(cost)}${settlement?.transaction ? `. Transaction: ${settlement.transaction}` : ""}. ${formatUsdc(after.oath.spendCap - after.oath.spent)} of the total is left.`
          : "Cost: nothing",
      ];
      return `${summary.join("\n")}\n\n${shown}`;
    }, true),
  );

  return server;
}
