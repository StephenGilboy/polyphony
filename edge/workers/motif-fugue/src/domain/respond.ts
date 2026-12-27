// What the readers' Tools answer (FUG-0005), from what @polyphony/fugue
// gave. Pure. Every decision is fugue-core's: whether a Response is well
// formed, who sent it, what the acknowledgement says. These builders only
// map its answers to a Contract ToolResult, the same way every time.
import type { ToolResult } from "@polyphony/counterpoint";
import type { BindingError } from "@polyphony/fugue";
import { type CallAnswer, refusedFor } from "@polyphony/motif/domain";
import { INTERNAL, okAnswer, reasonOf, rulesOf } from "./tools.ts";

/**
 * The refusal of a call whose sender the core won't accept: the chat
 * Subject without a chat session (chat sends wait for FU-772) is the same
 * fixed refusal a caller gets for a missing Scope, `refused_chat` in the
 * log only. Any other failure is internal.
 */
export function senderRefusal(error: BindingError): CallAnswer {
  if (rulesOf(error).includes("sender_mismatch")) return refusedFor("refused_chat");
  return { result: INTERNAL, outcome: "internal", reason: reasonOf(error), kid: null };
}

/**
 * What every readers' Tool answers while Responses are closed (FUG-0011,
 * D-389): one fixed answer, whatever the Tool, the arguments or the sender,
 * so it says nothing about limits, duplicates or the Post. `unavailable`,
 * because it is a state of the blog that will change, not the caller's fault.
 */
export const CLOSED: ToolResult = { kind: "err", code: "unavailable", message: "Responses aren't open on this blog yet." };

/** The closed answer: outcome refused (a choice, not a fault), `closed` in the log only. */
export function closedRefusal(): CallAnswer {
  return { result: CLOSED, outcome: "refused", reason: "closed", kid: null };
}

/** Rules about the Post itself (not the reader's words): the Post isn't there to answer. */
const POST_RULES = new Set(["not_listed", "missing_version", "hash_mismatch", "stale_index"]);

/** Whether the core refused a Response because of its Post rather than its words. */
export function isPostRefusal(error: BindingError): boolean {
  return rulesOf(error).some((r) => POST_RULES.has(r));
}

/**
 * A Response, Reaction or Vote the core refused: `invalid_arguments`, each problem by its
 * path and the core's fixed hint. The core gives a reader no samples, so
 * nothing the sender wrote comes back. Anything but a refusal is internal.
 */
export function refusedResponse(error: BindingError, what: "Response" | "Reaction" | "Vote" = "Response"): { result: ToolResult; reason: string } {
  if (error.type !== "Refused") return { result: INTERNAL, reason: reasonOf(error) };
  const lines = error.detail.problems.map((p) => `${p.path}: ${p.hint ?? p.rule}`);
  const message = [`The ${what} was not accepted. Nothing was stored.`, ...lines].join("\n");
  return { result: { kind: "err", code: "invalid_arguments", message }, reason: reasonOf(error) };
}

/** The fixed acknowledgement: the same for every Response stored, and for a duplicate. */
export function acknowledged(ack: unknown): ToolResult {
  return okAnswer(ack);
}

const HOUR = 3600;
const DAY = 86400;

/**
 * Where the limits' windows start at `now` (Unix seconds): the last hour
 * and the last day, sliding, and the current UTC day for the global cap
 * (D-113's "per hour", "per day", "per day across everyone"). The limits'
 * numbers are config the core reads; only these window lengths are here.
 */
export function windowsAt(now: number): { hour: number; day: number; utcDay: number } {
  return { hour: now - HOUR + 1, day: now - DAY + 1, utcDay: now - (now % DAY) };
}

/** Counts that include this send, as the core reads them: before this one. */
export function before<T extends Record<string, number>>(counts: T): T {
  return Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, Math.max(0, n - 1)])) as T;
}

/**
 * A limit reached: the core's fixed wording, the same whichever limit, as
 * `unavailable`; which one is never said, not even in the log.
 */
export function limitRefusal(message: string | null): { result: ToolResult; reason: string } {
  if (message === null) return { result: INTERNAL, reason: "limit-without-message" };
  return { result: { kind: "err", code: "unavailable", message }, reason: "limit" };
}
