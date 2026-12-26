// What a call carries besides its claims, Tool and arguments (CTR-0010), for
// a Motif that asks forms. Pure. What the texts hold is Counterpoint's to
// read (readRetry, formElicitationDeclared).
import { MAX_ARGS_BYTES, utf8Length } from "./call.ts";

/**
 * The request's `_meta` as JSON text, the `requestState` and the
 * `inputResponses` as JSON text (MCP 2026-07-28), each exactly as Cadence
 * received it, or null when the call has none.
 */
export type CallInput = { readonly meta: string | null; readonly requestState: string | null; readonly inputResponses: string | null };

/** A call with none of them. */
export const NO_INPUT: CallInput = Object.freeze({ meta: null, requestState: null, inputResponses: null });

function optionalText(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return null;
  return typeof v === "string" && v.length <= MAX_ARGS_BYTES && utf8Length(v) <= MAX_ARGS_BYTES ? v : undefined;
}

/**
 * The call's input from its three optional values: each absent (undefined
 * or null), or a string within MAX_ARGS_BYTES. Anything else is undefined: a
 * call shape refused before the claims, as the arguments' is.
 */
export function callInput(meta: unknown, requestState: unknown, inputResponses: unknown): CallInput | undefined {
  const [m, r, i] = [optionalText(meta), optionalText(requestState), optionalText(inputResponses)];
  return m === undefined || r === undefined || i === undefined ? undefined : { meta: m, requestState: r, inputResponses: i };
}
