import { usdc } from "@oath-protocol/sdk";
import { PublicKey } from "@solana/web3.js";
import { parseArgs, type ParseArgsConfig } from "node:util";

/** A mistake by the person typing. The message is shown as it is. */
export class UsageError extends Error {}

type Spec = NonNullable<ParseArgsConfig["options"]>;

/** Options every command takes. */
const COMMON: Spec = {
  json: { type: "boolean" },
  keypair: { type: "string" },
  url: { type: "string" },
  help: { type: "boolean", short: "h" },
};

export interface Parsed {
  values: Record<string, string | boolean | (string | boolean)[] | undefined>;
  positionals: string[];
}

export function parse(
  command: string,
  argv: string[],
  options: Spec = {},
  positionals: string[] = [],
): Parsed {
  const negative = argv.find((a) => /^-\d/.test(a));
  if (negative) {
    throw new UsageError(
      `"${negative}" is below zero. Amounts and days have to be more than zero.`,
    );
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: { ...COMMON, ...options },
      allowPositionals: true,
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : String(err);
    const option = /'?(--[\w-]+)/.exec(message)?.[1];
    if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
      throw new UsageError(
        `Unknown option ${option}. Run "oath ${command} --help" to see what it takes.`,
      );
    }
    if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") {
      throw new UsageError(`${option} needs a value.`);
    }
    throw new UsageError(message);
  }
  const { values, positionals: given } = parsed;
  if (!values.help && given.length !== positionals.length) {
    const wanted = positionals.map((p) => `<${p}>`).join(" ");
    throw new UsageError(
      given.length < positionals.length
        ? `Missing ${positionals[given.length]}. Usage: oath ${command} ${wanted}`
        : `Unexpected "${given[positionals.length]}". Usage: oath ${command} ${wanted}`,
    );
  }
  return { values, positionals: given };
}

export function address(value: string, what: string): PublicKey {
  try {
    return new PublicKey(value);
  } catch {
    throw new UsageError(`${what} "${value}" is not a Solana address.`);
  }
}

/** Dollars such as 20 or 12.50. */
export function money(value: string, what: string): bigint {
  try {
    const amount = usdc(value.replace(/^\$/, ""));
    if (amount > 0n) return amount;
  } catch {
    // reported below
  }
  throw new UsageError(
    `${what} must be an amount above zero in dollars, such as 20 or 12.50. Got "${value}".`,
  );
}

export function positive(value: string, what: string): number {
  const n = /^\d*\.?\d+$/.test(value) ? Number(value) : NaN;
  if (!(n > 0)) {
    throw new UsageError(
      `${what} must be a number above zero, such as 7 or 0.5. Got "${value}".`,
    );
  }
  return n;
}

/** The longest an oath may run. A typo such as 99999999999 days is turned away before anything is sent. */
export const MAX_DAYS = 3650;

export function days(value: string, what: string): number {
  const n = positive(value, what);
  if (n > MAX_DAYS) {
    throw new UsageError(
      `${what} can be at most ${MAX_DAYS} days (about ten years). Got "${value}".`,
    );
  }
  return n;
}

export const strings = (v: Parsed["values"][string]): string[] =>
  Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];

export const str = (v: Parsed["values"][string]): string | undefined =>
  typeof v === "string" ? v : undefined;
