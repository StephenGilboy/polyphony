// What a call to Tonic takes and answers beside what every Motif shares
// (@polyphony/motif/domain): the bounds on its arguments (Tonic's Tools take
// at most a year, a short area name or a query) and the fixed Unavailable
// answer of a Profile that can't be served (TON-0002). Pure.
import { type ToolResult, loggableKid } from "@polyphony/counterpoint";
import type { ArgBytes, CallAnswer } from "@polyphony/motif/domain";
import { MAX_DRAFT_ARGS_BYTES } from "@polyphony/tonic";

/** 4 KiB of UTF-8, and 260 KiB for tonic.draft_profile, which carries a whole Profile document (TON-0007). */
export const ARG_BYTES: ArgBytes = { every: 4 * 1024, tools: { "tonic.draft_profile": MAX_DRAFT_ARGS_BYTES } };

/** The one answer to every storage, pointer, signature, hash or parser failure: it names none of them. */
export const UNAVAILABLE: ToolResult = { kind: "err", code: "unavailable", message: "unavailable" };

/** The fixed Unavailable answer; why (and a well-formed key id) go to the log only. */
export function unavailableFor(reason: string, kid: string | null): CallAnswer {
  return { result: UNAVAILABLE, outcome: "unavailable", reason, kid: loggableKid(kid) };
}
