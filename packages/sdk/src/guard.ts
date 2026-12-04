import type { PublicKey } from "@solana/web3.js";

import { verifyActionScope } from "./scope.js";
import type { ActionIntent, OathAccountView, OathErrorCode } from "./types.js";

export class OathViolationError extends Error {
  readonly code: OathErrorCode | "UnknownError";
  readonly oathPda: string;
  readonly intent: ActionIntent;

  constructor(params: {
    code: OathErrorCode | "UnknownError";
    message: string;
    oathPda: string;
    intent: ActionIntent;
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
    intent: ActionIntent;
  }): Promise<string>;
}

export interface GuardedExecutionResult<TOutput> {
  output: TOutput;
  signature: string;
  oathPda: string;
}

/**
 * Fail-closed middleware that wraps any AI agent tool (LangChain, Vercel AI SDK,
 * Solana Agent Kit, MCP, Gemini/OpenAI tool calls).
 *
 * Guarantees:
 *   1. Pre-flight scope check against live on-chain Oath state.
 *   2. On-chain `record_action` (or `record_action_with_domain`) MUST confirm
 *      before `toolFn` is ever invoked.
 *   3. Any scope violation or RPC rejection aborts execution and throws
 *      `OathViolationError` without calling `toolFn`.
 */
export function withOathGuard<TInput, TOutput>(options: {
  transport: OathGuardTransport;
  oathPda: PublicKey;
  extractIntent: (input: TInput) => ActionIntent;
  toolFn: (input: TInput, onChainTx: string) => Promise<TOutput>;
  skipPreflightCheck?: boolean;
}): (input: TInput) => Promise<GuardedExecutionResult<TOutput>> {
  return async (input: TInput): Promise<GuardedExecutionResult<TOutput>> => {
    const intent = options.extractIntent(input);
    const oathPdaStr = options.oathPda.toBase58();

    if (!options.skipPreflightCheck) {
      const oath = await options.transport.fetchOath(options.oathPda);
      if (!oath) {
        throw new OathViolationError({
          code: "OathNotActive",
          message: `Oath account ${oathPdaStr} does not exist on-chain.`,
          oathPda: oathPdaStr,
          intent,
        });
      }

      const check = verifyActionScope(oath, intent);
      if (!check.allowed) {
        throw new OathViolationError({
          code: check.code,
          message: check.reason,
          oathPda: oathPdaStr,
          intent,
        });
      }
    }

    let signature: string;
    try {
      signature = await options.transport.recordAction({
        oathPda: options.oathPda,
        intent,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const matchedCode = extractOathErrorCode(msg);
      throw new OathViolationError({
        code: matchedCode,
        message: `On-chain record_action reverted: ${msg}`,
        oathPda: oathPdaStr,
        intent,
      });
    }

    const output = await options.toolFn(input, signature);
    return { output, signature, oathPda: oathPdaStr };
  };
}

const KNOWN_CODES: OathErrorCode[] = [
  "UnauthorizedActionType",
  "RecipientNotAllowed",
  "PerTxCapExceeded",
  "SpendCapExceeded",
  "OathExpired",
  "OathNotActive",
  "ZeroAmount",
  "DomainSetMismatch",
  "DomainNotAllowed",
  "InvalidDomainProof",
  "UnauthorizedSigner",
];

function extractOathErrorCode(message: string): OathErrorCode | "UnknownError" {
  for (const code of KNOWN_CODES) {
    if (message.includes(code)) return code;
  }
  return "UnknownError";
}
