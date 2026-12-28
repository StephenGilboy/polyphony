// What the Fugue Motif's Tools answer, from what @polyphony/fugue gave
// (FUG-0003). Pure. Every decision about what is published, listed or
// shown is fugue-core's; these builders only map its answer to a Contract
// ToolResult, the same way every time:
//   - an ok answer (the core's NotFound included, which carries the frame)
//     is `ok`, its JSON the text content;
//   - a missing or refused index for fugue.latest, a stale index after one
//     retry, a missing or changed Post text, an unreadable floor or a
//     storage failure is `unavailable`;
//   - anything else is `internal`, with a fixed message.
// The shell never chooses between these.
import type { AnyToolResult, ToolResult } from "@polyphony/counterpoint";
import type { BindingError, Result } from "@polyphony/fugue";

/** What one call counted, for the log line: never words, slugs or text. */
export type Counts = { items: number; hits: number; appended: number; synced: number };

export const NO_COUNTS: Counts = Object.freeze({ items: 0, hits: 0, appended: 0, synced: 0 });

/** A Tool's answer, why it isn't ok (a fixed word, for the log only), and its counts. */
export type ToolOutcome = { readonly result: AnyToolResult; readonly reason: string | null; readonly counts: Counts };

export const UNAVAILABLE: ToolResult = Object.freeze({ kind: "err", code: "unavailable", message: "unavailable" });
export const INTERNAL: ToolResult = Object.freeze({ kind: "err", code: "internal", message: "internal" });
export const INVALID_WORDS: ToolResult = Object.freeze({ kind: "err", code: "invalid_arguments", message: "invalid arguments" });

/** An ok answer: the core's public answer as JSON text. */
export function okAnswer(value: unknown): ToolResult {
  return { kind: "ok", content: [{ type: "text", text: JSON.stringify(value) }] };
}

/** The core's rule names in a refusal; none for any other error. */
export function rulesOf(error: BindingError): string[] {
  return error.type === "Refused" ? error.detail.problems.map((p) => p.rule) : [];
}

/** A short, fixed reason for the log: the error type, or the first rule of a refusal. */
export function reasonOf(error: BindingError): string {
  return error.type === "Refused" ? `refused:${rulesOf(error)[0] ?? "unknown"}` : error.type;
}

export function outcome(result: AnyToolResult, reason: string | null, counts: Counts): ToolOutcome {
  return { result, reason, counts };
}

/**
 * fugue.read: the public Post, or the core's not-found answer when the core
 * refused it (a version the index doesn't list, a changed text). Over the
 * featured-row ceiling, or any other error: internal.
 */
export function readAnswer<P, N>(post: Result<P>, notFound: Result<N>): { result: ToolResult; reason: string | null } {
  if (post.ok) return { result: okAnswer(post.value), reason: null };
  if (post.error.type === "Refused") return notFoundAnswer(notFound, reasonOf(post.error));
  return { result: INTERNAL, reason: reasonOf(post.error) };
}

/** The core's not-found answer (the same bytes whatever the cause), with the reason for the log. */
export function notFoundAnswer<N>(notFound: Result<N>, reason: string): { result: ToolResult; reason: string | null } {
  return notFound.ok ? { result: okAnswer(notFound.value), reason } : { result: INTERNAL, reason: reasonOf(notFound.error) };
}

/** Rules on which fugue.latest answers unavailable: the index moved on, or a Post's stored text is missing or changed. */
const LATEST_UNAVAILABLE = new Set(["stale_index", "missing_version", "hash_mismatch", "not_listed"]);

/** Whether a refused latest page is a stale index, which the shell retries once with the index reloaded. */
export function isStale(error: BindingError): boolean {
  return rulesOf(error).includes("stale_index");
}

/** fugue.latest's answer from its page: ok, unavailable (never a partial page), or internal. */
export function latestAnswer<P>(page: Result<P>): { result: ToolResult; reason: string | null } {
  if (page.ok) return { result: okAnswer(page.value), reason: null };
  const unavailable = rulesOf(page.error).some((r) => LATEST_UNAVAILABLE.has(r));
  return { result: unavailable ? UNAVAILABLE : INTERNAL, reason: reasonOf(page.error) };
}

/** fugue.search's answer from its page: ok, unavailable for a changed Post text, or internal. */
export function searchAnswer<P>(page: Result<P>): { result: ToolResult; reason: string | null } {
  if (page.ok) return { result: okAnswer(page.value), reason: null };
  const unavailable = rulesOf(page.error).some((r) => r === "hash_mismatch" || r === "not_listed");
  return { result: unavailable ? UNAVAILABLE : INTERNAL, reason: reasonOf(page.error) };
}

/** Words the core refuses as a match string (empty, control characters, too many) are invalid arguments. */
export function wordsRefused(error: BindingError): { result: ToolResult; reason: string } {
  return { result: error.type === "Refused" ? INVALID_WORDS : INTERNAL, reason: reasonOf(error) };
}
