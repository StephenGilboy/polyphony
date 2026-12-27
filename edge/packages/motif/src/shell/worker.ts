// The entrypoint Cadence binds, for one Motif's definition.
import { WorkerEntrypoint } from "cloudflare:workers";
import { type MotifDefinition, type MotifEnv, handleCall, manifestJson } from "./motif.ts";

/**
 * What the binding answers. Declared as properties, not methods, so that a
 * Motif's class with a `call` of its own doesn't compile: it would answer
 * without the checks.
 */
export interface MotifCalls {
  /** The Tool manifest, as JSON text. */
  readonly manifest: () => Promise<string>;
  /**
   * Calls a Tool with signed Scope claims; a ToolResult as JSON text. The
   * claims cover all of the last five values (D-409).
   */
  readonly call: (signedClaims: string, tool: string, argsJson: string, metaJson?: string | null, requestState?: string | null, inputResponsesJson?: string | null) => Promise<string>;
}

export type MotifWorker<E extends MotifEnv = MotifEnv> = new (ctx: unknown, env: E) => WorkerEntrypoint<E> & MotifCalls;

/**
 * The class a Motif extends and exports. Every public method and getter of
 * that class answers over the binding, with no claims checked: only what the
 * platform itself calls belongs there, and each Motif's class test pins it.
 */
export function motifWorker<A, E extends MotifEnv, S, O extends string, V extends string, W = undefined>(definition: MotifDefinition<A, E, S, O, V, W>): MotifWorker<E> {
  return class extends WorkerEntrypoint<E> {
    async manifest(): Promise<string> {
      return manifestJson(definition);
    }

    async call(signedClaims: string, tool: string, argsJson: string, metaJson?: string | null, requestState?: string | null, inputResponsesJson?: string | null): Promise<string> {
      return handleCall(definition, this.env, signedClaims, { tool, argsJson, metaJson, requestState, inputResponsesJson }, (work) => this.ctx.waitUntil(work));
    }
  };
}
