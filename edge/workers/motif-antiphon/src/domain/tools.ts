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
import { type Form, NOT_TAKING_MESSAGES, type Problem, explainProblems } from "./words.ts";

/** A Tool's answer, and why it isn't ok (a fixed word, for the log only). */
export type ToolOutcome = { readonly result: ToolResult; readonly reason: string | null };

export const INTERNAL: ToolResult = Object.freeze({ kind: "err", code: "internal", message: "internal" });
const UNAVAILABLE: ToolResult = Object.freeze({ kind: "err", code: "unavailable", message: "unavailable" });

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

/** A Tool listed in the manifest whose PR in the chain hasn't landed (send: PR 3; my_messages: PR 4). */
export function notBuilt(): ToolOutcome {
  return { result: UNAVAILABLE, reason: "not_built" };
}
