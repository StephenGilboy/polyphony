// What the Repertoire Motif's Tools answer (REP-0003), from what
// @polyphony/repertoire gave. Pure, and imports no WASM package (its
// results are taken in the plain shape below). Every decision about what a
// caller may see is repertoire-core's; these builders only map its answer
// to a Contract ToolResult, the same way every time:
//   - an ok answer is `ok`, its JSON the text content. The core's
//     `not_found` is an ok answer too, so a hidden Lesson, a missing one and
//     an empty Library give the same bytes (B24);
//   - an Owner value that isn't a SubjectId (unset, unfilled, malformed:
//     InvalidOwner) or a stored Record the core refuses (StoredInvalid: a
//     tampered row) is `unavailable`, never a fallback to Visitor;
//   - an id that isn't a Lesson id, or search words the core refuses, is
//     `invalid_arguments` (their spelling says nothing about what is
//     stored);
//   - anything else is `internal`, with a fixed message.
// The shell never chooses between these.
import type { AnyToolResult, ToolResult } from "@polyphony/counterpoint";
import { INVALID_ARGUMENTS } from "./call.ts";

/** A binding result as the shell hands it over: the value, or an error by type (and the argument it names, if any). */
export type CoreResult = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: { readonly type: string; readonly detail?: unknown } };

/**
 * What one call counted, for the log line, in the shared logger's count
 * names: `items` the Lessons answered, `hits` the Records given to the core
 * (search hits, PR 4). Never ids, words or Lesson text.
 */
export type Counts = { readonly items: number; readonly hits: number; readonly appended: number; readonly synced: number };

export const NO_COUNTS: Counts = Object.freeze({ items: 0, hits: 0, appended: 0, synced: 0 });

/** A Tool's answer, why it isn't ok (a fixed word, for the log only), and its counts. */
export type ToolOutcome = { readonly result: AnyToolResult; readonly reason: string | null; readonly counts: Counts };

export const UNAVAILABLE: ToolResult = Object.freeze({ kind: "err", code: "unavailable", message: "unavailable" });
export const INTERNAL: ToolResult = Object.freeze({ kind: "err", code: "internal", message: "internal" });

/** An ok answer: the core's public answer as JSON text. */
export function okAnswer(value: unknown): ToolResult {
  return { kind: "ok", content: [{ type: "text", text: JSON.stringify(value) }] };
}

export function outcome(result: AnyToolResult, reason: string | null, counts: Counts = NO_COUNTS): ToolOutcome {
  return { result, reason, counts };
}

/** The argument a binding error names, if it names one. */
function argumentOf(error: { readonly detail?: unknown }): string | undefined {
  const d = error.detail;
  if (d === null || typeof d !== "object") return undefined;
  const a = (d as { argument?: unknown }).argument;
  return typeof a === "string" ? a : undefined;
}

/** A short, fixed reason for the log: the error type, and the argument it names. */
export function reasonOf(error: { readonly type: string; readonly detail?: unknown }): string {
  const a = argumentOf(error);
  return a === undefined ? error.type : `${error.type}:${a}`;
}

/** A binding error as a Tool answer (see the header for the mapping). */
export function failure(error: { readonly type: string; readonly detail?: unknown }): ToolOutcome {
  const reason = reasonOf(error);
  if (error.type === "InvalidOwner" || error.type === "StoredInvalid") return outcome(UNAVAILABLE, reason);
  if (error.type === "InvalidWire" && argumentOf(error) === "id") return outcome(INVALID_ARGUMENTS, reason);
  if ((error.type === "Refused" || error.type === "TooLarge") && argumentOf(error) === "words") return outcome(INVALID_ARGUMENTS, reason);
  return outcome(INTERNAL, reason);
}

/** repertoire.themes: the configured vocabulary, as the core answered it. */
export function themesAnswer(r: CoreResult): ToolOutcome {
  return r.ok ? outcome(okAnswer(r.value), null) : failure(r.error);
}

/** repertoire.read: the core's framed lookup, found or not_found alike; `records` is how many Records it was given. */
export function readAnswer(r: CoreResult, records: number): ToolOutcome {
  if (!r.ok) return failure(r.error);
  const found = (r.value as { result?: unknown }).result === "found" ? 1 : 0;
  return outcome(okAnswer(r.value), found === 1 ? null : "not_found", { items: found, hits: records, appended: 0, synced: 0 });
}

/**
 * Whether every Theme a search filters by is in the vocabulary the core's
 * themes() answered for this config (exact words; the core made them). An
 * unknown Theme is invalid_arguments, before any storage is read.
 */
export function knownThemes(requested: readonly string[], vocabulary: readonly string[]): boolean {
  return requested.every((t) => vocabulary.includes(t));
}

/** A Theme filter the core's vocabulary doesn't hold: invalid_arguments, with a fixed log reason. */
export const UNKNOWN_THEME: ToolOutcome = Object.freeze(outcome(INVALID_ARGUMENTS, "unknown_theme"));

/** repertoire.search: the core's framed page (an empty one too); `records` is how many Records it was given. */
export function searchAnswer(r: CoreResult, records: number): ToolOutcome {
  if (!r.ok) return failure(r.error);
  const found = (r.value as { found?: unknown }).found;
  return outcome(okAnswer(r.value), null, { items: Array.isArray(found) ? found.length : 0, hits: records, appended: 0, synced: 0 });
}
