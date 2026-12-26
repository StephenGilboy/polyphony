// What the Antiphon Motif's Tools answer (ANT-0003). Pure. Every decision
// about a Message is antiphon-core's; these builders only map its answer to
// a Contract ToolResult, the same way every time:
//   - an ok answer is `ok`, its JSON the text content (stored text only ever
//     leaves as JSON string values, B6);
//   - no Vocabulary is `unavailable` with the fixed words (D-104);
//   - a refused Message is `invalid_arguments`, naming each Field by its
//     label (D-123);
//   - anything else is `internal`, with a fixed message.
import type { ToolResult } from "@polyphony/counterpoint";
import { REFUSAL } from "@polyphony/motif/domain";
import { type Form, LIMIT_REFUSAL, NOT_TAKING_MESSAGES, type Problem, explainProblems } from "./words.ts";

/**
 * A Tool's answer, and for the log only: why it isn't ok (a fixed word),
 * how many keys the caller sent (never their values), and `refused_chat`
 * when the chat Subject was turned away (drift 2), so an unexpected one
 * shows up although the caller sees the ordinary refusal. `later` is a
 * send's Queue step.
 */
export type ToolOutcome = {
  readonly result: ToolResult;
  readonly reason: string | null;
  readonly count?: number;
  readonly refusedChat?: true;
  /** What is left to do once the caller has its answer; it may fail. */
  readonly later?: () => Promise<void>;
};

/** Who the verified claims say is calling: a verified Subject, or the reserved chat Subject (FU-320). */
export type Caller = { readonly kind: "verified"; readonly subject: string } | { readonly kind: "chat" };

/** The caller from the claims' Subject: only a Subject other than the reserved chat Subject is verified (FU-320). */
export function callerOf(subject: string): Caller {
  return subject === "chat" ? { kind: "chat" } : { kind: "verified", subject };
}

export const INTERNAL: ToolResult = Object.freeze({ kind: "err", code: "internal", message: "internal" });

/** An ok answer: antiphon-core's public answer as JSON text. */
export function okAnswer(value: unknown): ToolOutcome {
  return { result: { kind: "ok", content: [{ type: "text", text: JSON.stringify(value) }] }, reason: null };
}

/** No Vocabulary is set: nothing is stored (D-104). */
export function notTakingMessages(): ToolOutcome {
  return { result: { kind: "err", code: "unavailable", message: NOT_TAKING_MESSAGES }, reason: "no_vocabulary" };
}

/** antiphon-core refused the sender's Message: each problem by its Field's label. */
export function refusedMessage(problems: readonly Problem[], form: Form | undefined): ToolOutcome {
  return {
    result: { kind: "err", code: "invalid_arguments", message: explainProblems(problems, form) },
    reason: `refused:${problems[0]?.rule ?? "unknown"}`,
  };
}

/** Any other failure: a fixed answer, the reason only in the log. */
export function internal(reason: string): ToolOutcome {
  return { result: INTERNAL, reason };
}

/** A send limit reached, or no limits configured: one refusal for all (D-97); which one only in the log. */
export function limitRefusal(reason: "limits_unset" | "limit:burst" | "limit:reached"): ToolOutcome {
  return { result: { kind: "err", code: "unavailable", message: LIMIT_REFUSAL }, reason };
}

/**
 * The chat Subject calling send or my_messages: refused until chat sends
 * have a carrier (FU-764). The same fixed refusal as any other, so it is
 * no oracle; the log says refused_chat.
 */
export function refusedChat(): ToolOutcome {
  return { result: REFUSAL, reason: "chat", refusedChat: true };
}


/** One of a sender's own Messages as antiphon.my_messages answers it: never its text, a Tag, a Priority or a summary. */
export type MineEntry = { readonly reference: string; readonly sent: string; readonly state: "received" | "read" | "handled" };

const STATES = new Set(["received", "read", "handled"]);

/** The entry for a row antiphon-core accepted as the caller's, or null when a column isn't what the schema holds. */
export function mineEntry(reference: unknown, state: unknown, arrivedMinute: unknown): MineEntry | null {
  if (typeof reference !== "string" || typeof state !== "string" || !STATES.has(state)) return null;
  if (!Number.isSafeInteger(arrivedMinute) || (arrivedMinute as number) < 0) return null;
  return { reference, sent: new Date((arrivedMinute as number) * 60_000).toISOString(), state: state as MineEntry["state"] };
}
