// What a call carries besides its claims, Tool and arguments (REP-0005 PR
// 3, CTR-0010): Repertoire's own, beside the Motif template's call.ts. Pure.
import { MAX_ARGS_BYTES, utf8Length } from "./call.ts";

/**
 * What a retried or form-capable call carries besides its arguments
 * (CTR-0010, MCP 2026-07-28): the request's `_meta` as JSON text, the
 * `requestState` and the `inputResponses` as JSON text, each exactly as
 * Cadence received it, or null when the call has none (CAD-0012 passes
 * them through).
 */
export type CallInput = { readonly meta: string | null; readonly requestState: string | null; readonly inputResponses: string | null };

/** A call with none of them: every call before CAD-0012. */
export const NO_INPUT: CallInput = Object.freeze({ meta: null, requestState: null, inputResponses: null });

function optionalText(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  return typeof v === "string" && v.length <= MAX_ARGS_BYTES && utf8Length(v) <= MAX_ARGS_BYTES ? v : undefined;
}

/**
 * The call's input from its three optional RPC arguments: each absent
 * (undefined or null), or a string within MAX_ARGS_BYTES; anything else is
 * a call shape refused as invalid_arguments, before the claims. What the
 * texts hold is Counterpoint's to read (readRetry, formElicitationDeclared).
 */
export function callInput(meta: unknown, requestState: unknown, inputResponses: unknown): CallInput | undefined {
  const [m, r, i] = [optionalText(meta), optionalText(requestState), optionalText(inputResponses)];
  return m === undefined || r === undefined || i === undefined ? undefined : { meta: m, requestState: r, inputResponses: i };
}
