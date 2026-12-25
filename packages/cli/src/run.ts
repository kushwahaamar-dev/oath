import { errorCodeIn, OATH_IDL } from "@oath-protocol/sdk";

import { add, end, RAISE_OPTIONS, raise } from "./commands/money.js";
import { check, pay, PAY_OPTIONS } from "./commands/agent.js";
import { keep, KEEP_OPTIONS } from "./commands/keep.js";
import { NEW_OPTIONS, newOath } from "./commands/new.js";
import { list, show } from "./commands/show.js";
import { type Deps, openSession, type Session } from "./context.js";
import { parse, type Parsed, UsageError } from "./options.js";
import { type Result, toJson } from "./render.js";

const MONEY = "<dollars>";

interface Command {
  usage: string;
  summary: string;
  options?: Parameters<typeof parse>[2];
  positionals?: string[];
  run: (session: Session, parsed: Parsed) => Promise<Result>;
}

const COMMANDS: Record<string, Command> = {
  new: {
    usage:
      "oath new --pay <address> --budget <dollars> --each <dollars> --days <n> [--pay <address> ...]\n" +
      "         [--website <site> ...] [--allow-helpers] [--agent-key <file>]\n" +
      "         [--mint <address> | --test-dollars] [--stake <SOL>]",
    summary:
      "Open an oath: set the limits, make the agent's key, and put the money in a purse you own.",
    options: NEW_OPTIONS,
    run: newOath,
  },
  show: {
    usage: "oath show <oath>",
    summary:
      "Show an oath: its limits, what is spent and what the purse holds.",
    positionals: ["oath"],
    run: show,
  },
  list: {
    usage: "oath list [--user <address>]",
    summary: "List your oaths.",
    options: { user: { type: "string" } },
    run: list,
  },
  add: {
    usage: `oath add <oath> ${MONEY}`,
    summary: "Put more money in the purse.",
    positionals: ["oath", "dollars"],
    run: add,
  },
  raise: {
    usage:
      "oath raise <oath> [--budget <dollars>] [--each <dollars>] [--days <n>] [--pay <address> ...]",
    summary:
      "Raise a limit: the total, the amount per payment, the end date (days from now) or the recipients.",
    options: RAISE_OPTIONS,
    positionals: ["oath"],
    run: raise,
  },
  end: {
    usage: "oath end <oath>",
    summary: "End the oath and take all the money back in one transaction.",
    positionals: ["oath"],
    run: end,
  },
  pay: {
    usage: `oath pay <oath> <recipient> ${MONEY} [--agent-key <file>] [--website <site>]`,
    summary: "Pay a listed recipient, as the agent.",
    options: PAY_OPTIONS,
    positionals: ["oath", "recipient", "dollars"],
    run: pay,
  },
  check: {
    usage: `oath check <oath> <recipient> ${MONEY} [--website <site>]`,
    summary: "Say whether a payment would be allowed and, if not, why.",
    options: { website: { type: "string" } },
    positionals: ["oath", "recipient", "dollars"],
    run: check,
  },
  keep: {
    usage: "oath keep [--once | --watch] [--every <seconds>]",
    summary:
      "Do the chores anyone may do: return the stake of expired oaths, stop and settle finished sub-oaths.",
    options: KEEP_OPTIONS,
    run: keep,
  },
};

const GLOBAL = `
Options for every command:
  --keypair <file>  the key that owns the money (default: the Solana CLI's ~/.config/solana/id.json)
  --url <address>   devnet, mainnet, localhost or an http(s) address (default: SOLANA_RPC_URL, else devnet)
  --json            print JSON instead of sentences
  --help            show help for a command`;

const overview = () =>
  [
    "oath: limits on what an AI agent can spend, held by the person who owns the money.",
    "",
    ...Object.entries(COMMANDS).map(
      ([name, c]) => `  ${name.padEnd(6)} ${c.summary}`,
    ),
    GLOBAL,
    "",
    'Run "oath <command> --help" for a command\'s options.',
  ].join("\n");

/** A failed transaction, said in a sentence. */
function sentence(err: unknown): string {
  if (err instanceof UsageError) return err.message;
  const logs = (err as { logs?: string[] }).logs ?? [];
  const message = err instanceof Error ? err.message : String(err);
  const code = errorCodeIn([message, ...logs].join("\n"));
  if (code) {
    const found = OATH_IDL.errors.find(
      (e) => e.name.toLowerCase() === code.toLowerCase(),
    );
    return `The program refused this: ${found?.msg ?? code}`;
  }
  if (/insufficient (funds|lamports)|0x1\b/i.test(message + logs.join(" "))) {
    return "The wallet does not hold enough for this. Check its SOL and token balances.";
  }
  return message.split("\n")[0]!;
}

/** Run the command line. Returns the exit code. */
export async function run(argv: string[], deps: Deps): Promise<number> {
  const [name, ...rest] = argv;
  if (!name || name === "--help" || name === "-h" || name === "help") {
    deps.out(overview());
    return name ? 0 : 1;
  }
  const command = COMMANDS[name];
  if (!command) {
    deps.err(`"${name}" is not a command. Run "oath --help" to see them.`);
    return 1;
  }
  const json = rest.includes("--json");
  try {
    const parsed = parse(name, rest, command.options, command.positionals);
    if (parsed.values.help) {
      deps.out(`${command.usage}\n\n${command.summary}\n${GLOBAL}`);
      return 0;
    }
    const result = await command.run(openSession(parsed.values, deps), parsed);
    deps.out(json ? toJson(result.data) : result.text);
    return 0;
  } catch (err) {
    const message = sentence(err);
    deps.err(message);
    if (json) deps.out(toJson({ error: message }));
    return 1;
  }
}
