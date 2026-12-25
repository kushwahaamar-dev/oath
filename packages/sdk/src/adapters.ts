import type { PublicKey } from "@solana/web3.js";

import {
  withOathGuard,
  type GuardedExecutionResult,
  type OathGuardTransport,
} from "./guard.js";
import type { ActionIntent } from "./types.js";

/**
 * A Vercel AI SDK tool (`{ description, parameters, execute }`) that runs only
 * after its action is recorded under the oath.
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
 * Runs function calls from any model API by name, each one only after its
 * action is recorded under the oath.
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
