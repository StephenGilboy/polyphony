// The Owner's writes to a Message or a sender (ANT-0006 PR 4). Pure. What a
// Correction may say is antiphon-core's; this file checks the arguments'
// shape, names what changed, and lays out the answers. A refused write is an
// ok answer that says why, because Cadence replaces an error's text.
import type { InEffect } from "@polyphony/antiphon";
import type { ParsedArgs } from "@polyphony/motif/domain";
import { MARKS, type MarkName, STATES, type State, TOOL_SENDER_SET, TOOL_STATE_SET, TOOL_TRIAGE_SET } from "./names.ts";
import { type ToolOutcome, okAnswer } from "./tools.ts";

export type WriteArgs =
  /** `change`: the Correction asked for, serialised once for the core, which checks every value in it. */
  | { readonly tool: typeof TOOL_TRIAGE_SET; readonly reference: string; readonly change: string }
  | { readonly tool: typeof TOOL_STATE_SET; readonly reference: string; readonly state: State }
  | { readonly tool: typeof TOOL_SENDER_SET; readonly reference: string; readonly mark: MarkName };

const CORRECTED = new Set(["priority", "category", "tags"]);

/** A write's arguments; not ok for a wrong shape or any key the Tool doesn't list. Undefined when `tool` isn't one of these. */
export function parseWriteArgs(tool: string, args: Readonly<Record<string, unknown>>): ParsedArgs<WriteArgs> | undefined {
  if (tool !== TOOL_TRIAGE_SET && tool !== TOOL_STATE_SET && tool !== TOOL_SENDER_SET) return undefined;
  const { reference, ...rest } = args;
  // Any text will do: one that isn't a reference names no Message, which is not_found like every other.
  if (typeof reference !== "string") return { ok: false };
  const keys = Object.keys(rest);
  if (tool === TOOL_TRIAGE_SET) {
    return keys.every((k) => CORRECTED.has(k)) ? { ok: true, value: { tool, reference, change: JSON.stringify(rest) } } : { ok: false };
  }
  if (keys.length !== 1) return { ok: false };
  if (tool === TOOL_STATE_SET) {
    const state = rest.state as State;
    return STATES.includes(state) ? { ok: true, value: { tool, reference, state } } : { ok: false };
  }
  const mark = rest.mark as MarkName;
  return MARKS.includes(mark) ? { ok: true, value: { tool, reference, mark } } : { ok: false };
}

/** One value the Owner changed on a Message, as its change record keeps it. */
export type Change = { readonly field: "priority" | "category" | "tags" | "state"; readonly previous: string; readonly next: string };

/** What a Correction changed: each part whose value in effect, or who set it, is different now. */
export function correctionChanges(before: InEffect, after: InEffect): readonly Change[] {
  const changes: Change[] = [];
  for (const field of ["priority", "category", "tags"] as const) {
    const [previous, next] = [before[field], after[field]];
    const text = (v: string | readonly string[]) => (typeof v === "string" ? v : JSON.stringify(v));
    if (previous.by !== next.by || text(previous.value) !== text(next.value)) changes.push({ field, previous: text(previous.value), next: text(next.value) });
  }
  return changes;
}

const done = (reference: string, now: object): ToolOutcome => ({ ...okAnswer({ done: true, reference, ...now }), count: 1 });

/** antiphon.triage_set's answer: what is in effect now. */
export const corrected = (reference: string, { priority, category, tags }: InEffect): ToolOutcome => done(reference, { in_effect: { priority, category, tags } });

/** antiphon.state_set's answer. */
export const stateSet = (reference: string, state: State): ToolOutcome => done(reference, { state });

/** antiphon.sender_set's answer. */
export const senderSet = (reference: string, mark: MarkName): ToolOutcome => done(reference, { mark });

/** The core refused a Correction: each problem by path and rule, never a value from it. Nothing is stored. */
export function correctionRefused(problems: readonly { readonly path: string; readonly rule: string }[]): ToolOutcome {
  return { ...okAnswer({ done: false, findings: problems.map(({ path, rule }) => ({ path, rule })) }), reason: "findings" };
}

/**
 * Nothing is stored, because: what was read has changed since; the Message
 * or a record of it can't be read; or it came from the chat, whose visitors
 * share one Subject, so a Mark would reach all of them.
 */
export function writeRefused(refusal: "changed" | "unreadable" | "chat_sender"): ToolOutcome {
  return { ...okAnswer({ done: false, refusal }), reason: refusal };
}
