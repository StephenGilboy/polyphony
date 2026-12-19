// What the readers' Tools answer (FUG-0005), from what @polyphony/fugue
// gave. Pure. Every decision is fugue-core's: whether a Response is well
// formed, who sent it, what the acknowledgement says. These builders only
// map its answers to a Contract ToolResult, the same way every time.
import type { ToolResult } from "@polyphony/counterpoint";
import type { BindingError } from "@polyphony/fugue";
import { type CallAnswer, refusedFor } from "./call.ts";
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

/** Rules about the Post itself (not the reader's words): the Post isn't there to answer. */
const POST_RULES = new Set(["not_listed", "missing_version", "hash_mismatch", "stale_index"]);

/** Whether the core refused a Response because of its Post rather than its words. */
export function isPostRefusal(error: BindingError): boolean {
  return rulesOf(error).some((r) => POST_RULES.has(r));
}

/**
 * A Response the core refused: `invalid_arguments`, each problem by its
 * path and the core's fixed hint. The core gives a reader no samples, so
 * nothing the sender wrote comes back. Anything but a refusal is internal.
 */
export function refusedResponse(error: BindingError): { result: ToolResult; reason: string } {
  if (error.type !== "Refused") return { result: INTERNAL, reason: reasonOf(error) };
  const lines = error.detail.problems.map((p) => `${p.path}: ${p.hint ?? p.rule}`);
  const message = ["The Response was not accepted. Nothing was stored.", ...lines].join("\n");
  return { result: { kind: "err", code: "invalid_arguments", message }, reason: reasonOf(error) };
}

/** The fixed acknowledgement: the same for every Response stored, and for a duplicate. */
export function acknowledged(ack: unknown): ToolResult {
  return okAnswer(ack);
}
