import type { PublicKey } from "@solana/web3.js";

import {
  withOathGuard,
  type GuardedExecutionResult,
  type OathGuardTransport,
} from "./guard.js";
import { verifyX402OathRequest } from "./x402.js";
import type { ActionIntent, OathAccountView } from "./types.js";

/**
 * Drop-in adapter for Vercel AI SDK tools (`{ description, parameters, execute }`).
 * Wraps `execute` so Solana `record_action` MUST confirm before the tool runs.
 */
export function createVercelAiOathTool<TSchema, TInput, TOutput>(config: {
  description: string;
  parameters: TSchema;
  transport: OathGuardTransport;
  oathPda: PublicKey;
  extractIntent: (input: TInput) => ActionIntent;
  execute: (input: TInput, onChainTx: string) => Promise<TOutput>;
}): {
  description: string;
  parameters: TSchema;
  execute: (input: TInput) => Promise<GuardedExecutionResult<TOutput>>;
} {
  const guarded = withOathGuard({
    transport: config.transport,
    oathPda: config.oathPda,
    extractIntent: config.extractIntent,
    toolFn: config.execute,
  });

  return {
    description: config.description,
    parameters: config.parameters,
    execute: guarded,
  };
}

export interface GuardedToolSpec<TInput = any, TOutput = any> {
  extractIntent: (input: TInput) => ActionIntent;
  handler: (input: TInput, onChainTx: string) => Promise<TOutput>;
}

/**
 * Drop-in tool dispatcher for OpenAI, Gemini, or Anthropic function calling.
 * Routes every named tool call through fail-closed Oath enforcement.
 */
export function createGuardedToolDispatcher(config: {
  transport: OathGuardTransport;
  oathPda: PublicKey;
  tools: Record<string, GuardedToolSpec>;
}): {
  dispatch: (
    toolName: string,
    args: unknown,
  ) => Promise<GuardedExecutionResult<unknown>>;
  toolNames: string[];
} {
  const wrapped: Record<
    string,
    (input: unknown) => Promise<GuardedExecutionResult<unknown>>
  > = {};

  for (const [name, spec] of Object.entries(config.tools)) {
    wrapped[name] = withOathGuard({
      transport: config.transport,
      oathPda: config.oathPda,
      extractIntent: spec.extractIntent,
      toolFn: spec.handler,
    });
  }

  return {
    toolNames: Object.keys(wrapped),
    async dispatch(toolName: string, args: unknown) {
      const fn = wrapped[toolName];
      if (!fn) {
        throw new Error(`Unknown guarded tool: ${toolName}`);
      }
      return fn(args);
    },
  };
}

/**
 * Framework-agnostic Web Fetch API gate for Next.js Route Handlers, Hono,
 * Cloudflare Workers, and Bun servers.
 *
 * Returns a `Response` (402 or 403) if the request fails Oath verification,
 * or `{ ok: true, oath, oathPda, oathTx }` if authorized.
 */
export function createHttpOathGate(config: {
  fetchOath: (oathPda: PublicKey) => Promise<OathAccountView | null>;
  expectedIntent?: (req: Request) => Partial<ActionIntent> | undefined;
}) {
  return async (
    req: Request,
  ): Promise<
    | { ok: true; oath: OathAccountView; oathPda: string; oathTx?: string }
    | { ok: false; response: Response }
  > => {
    const verdict = await verifyX402OathRequest({
      headers: req.headers,
      fetchOath: config.fetchOath,
      expectedIntent: config.expectedIntent?.(req),
    });

    if (!verdict.ok) {
      return {
        ok: false,
        response: new Response(
          JSON.stringify({ error: verdict.message, code: verdict.code }),
          {
            status: verdict.status,
            headers: { "content-type": "application/json" },
          },
        ),
      };
    }

    return verdict;
  };
}
