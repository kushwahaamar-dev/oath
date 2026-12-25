import type { PublicKey } from "@solana/web3.js";

import { OATH_IDL } from "./idl.js";
import { verifyActionScope } from "./scope.js";
import type { ActionIntent, OathAccountView, OathErrorCode } from "./types.js";

export type OathViolationCode = OathErrorCode | "UnknownError";

export class OathViolationError extends Error {
  readonly code: OathViolationCode;
  readonly oathPda: string;
  /** Missing when the tool call could not be read as an action at all. */
  readonly intent?: ActionIntent;

  constructor(params: {
    code: OathViolationCode;
    message: string;
    oathPda: string;
    intent?: ActionIntent;
  }) {
    super(params.message);
    this.name = "OathViolationError";
    this.code = params.code;
    this.oathPda = params.oathPda;
    this.intent = params.intent;
  }
}

export interface OathGuardTransport {
  fetchOath(oathPda: PublicKey): Promise<OathAccountView | null>;
  recordAction(params: {
    oathPda: PublicKey;
    chain?: readonly OathAccountView[];
    intent: ActionIntent;
  }): Promise<string>;
}

export interface GuardedExecutionResult<TOutput> {
  output: TOutput;
  signature: string;
  oathPda: string;
}

/**
 * Wrap a tool so it runs only after its action is recorded under the oath.
 * If the oath does not allow the action, or the chain cannot be reached, the
 * tool does not run and this throws an `OathViolationError`.
 *
 * Recording counts against the budget even if the tool then fails. It also
 * depends on the agent's code going through this wrapper. To protect money
 * from an agent that might not, use a purse (`pay`).
 */
export function withOathGuard<TInput, TOutput>(options: {
  transport: OathGuardTransport;
  oathPda: PublicKey;
  /** For a sub-oath: every oath above it, from `fetchChain`. */
  chain?: readonly OathAccountView[];
  extractIntent: (input: TInput) => ActionIntent;
  toolFn: (input: TInput, onChainTx: string) => Promise<TOutput>;
  skipPreflightCheck?: boolean;
}): (input: TInput) => Promise<GuardedExecutionResult<TOutput>> {
  const { transport, oathPda, chain, extractIntent, toolFn } = options;
  return async (input) => {
    let intent: ActionIntent | undefined;
    const violation = (code: OathViolationCode, message: string) =>
      new OathViolationError({
        code,
        message,
        oathPda: oathPda.toBase58(),
        intent,
      });

    try {
      intent = extractIntent(input);
    } catch (err) {
      throw violation(
        "UnknownError",
        `Could not read the action: ${messageOf(err)}`,
      );
    }

    if (!options.skipPreflightCheck) {
      const oath = await transport.fetchOath(oathPda);
      if (!oath) {
        throw violation(
          "OathNotActive",
          `Oath ${oathPda.toBase58()} does not exist on chain.`,
        );
      }
      const check = verifyActionScope(oath, intent, undefined, chain);
      if (!check.allowed) throw violation(check.code, check.reason);
    }

    let signature: string;
    try {
      signature = await transport.recordAction({ oathPda, chain, intent });
    } catch (err) {
      const message = messageOf(err);
      throw violation(
        errorCodeIn(message) ?? "UnknownError",
        `The program refused the action: ${message}`,
      );
    }

    return {
      output: await toolFn(input, signature),
      signature,
      oathPda: oathPda.toBase58(),
    };
  };
}

const messageOf = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

const ERRORS = OATH_IDL.errors.map((e) => ({
  name: (e.name[0]!.toUpperCase() + e.name.slice(1)) as OathErrorCode,
  code: e.code,
  hex: `custom program error: 0x${e.code.toString(16)}`,
}));

/** Find the program's error in a failed transaction's message or logs. */
export function errorCodeIn(text: string): OathErrorCode | undefined {
  return ERRORS.find(
    (e) =>
      text.includes(`Error Code: ${e.name}.`) ||
      text.includes(e.hex) ||
      // How a transaction that failed after it was sent reports the code.
      text.includes(`"Custom":${e.code}}`),
  )?.name;
}
