// The Owner's writes' flows (ANT-0006 PR 4): each reads the record, asks
// antiphon-core, and stores one guarded batch, which changes nothing if what
// was read has changed since. Reached only once the pipeline has seen the
// Owner's Subject.
import { type Result, correct, inEffect, markedSender } from "@polyphony/antiphon";
import { copiesOf } from "../domain/inbox.ts";
import { type MarkName, type State, TOOL_SENDER_SET, TOOL_STATE_SET, TOOL_TRIAGE_SET } from "../domain/names.ts";
import { isChanged, notFound } from "../domain/owner.ts";
import { type ToolOutcome, internal } from "../domain/tools.ts";
import { type WriteArgs, corrected, correctionChanges, correctionRefused, senderSet, stateSet, writeRefused } from "../domain/writing.ts";
import type { By } from "./storage.ts";
import type { ToolContext } from "./tools.ts";

export async function runWriteTool(args: WriteArgs, ctx: ToolContext): Promise<ToolOutcome> {
  const by = { minute: Math.floor(ctx.now / 60), grant: ctx.grant };
  try {
    switch (args.tool) {
      case TOOL_TRIAGE_SET:
        return await triageSetTool(args.reference, args.change, by, ctx);
      case TOOL_STATE_SET:
        return await stateSetTool(args.reference, args.state, by, ctx);
      case TOOL_SENDER_SET:
        return await senderSetTool(args.reference, args.mark, by, ctx);
    }
  } catch (e) {
    return isChanged(e) ? writeRefused("changed") : internal("store");
  }
}

/** The answer to a failed core call: a stored record that can't be read, or a fault. */
function failed(r: Result<unknown> & { ok: false }): ToolOutcome {
  return r.error.type === "StoredInvalid" ? writeRefused("unreadable") : internal(r.error.type);
}

/** antiphon.triage_set: the Owner's own Priority, Category or Tags, over Triage's and over an earlier Correction. */
async function triageSetTool(reference: string, change: string, by: By, { store, cutoffs }: ToolContext): Promise<ToolOutcome> {
  const row = await store.message(reference, cutoffs);
  if (row === null) return notFound();
  const before = inEffect(row.stored, row.triage, row.correction);
  if (!before.ok) return failed(before);
  // Never null: a Message is only stored under a Vocabulary, and no version is ever deleted.
  const vocabulary = await store.vocabulary();
  if (vocabulary === null) return internal("no_vocabulary");
  const next = correct(vocabulary, row.stored, row.correction, change);
  if (!next.ok) {
    if (next.error.type !== "Refused") return failed(next);
    return next.error.detail.argument === "change" ? correctionRefused(next.error.detail.problems) : internal(`refused:${next.error.detail.argument}`);
  }
  const correction = next.value.stored_correction;
  const after = inEffect(row.stored, row.triage, correction);
  if (!after.ok) return failed(after);
  await store.setCorrection(reference, row, before.value.priority.value === "spam", correction, copiesOf(after.value), correctionChanges(before.value, after.value), by);
  return corrected(reference, after.value);
}

/** antiphon.state_set: received, read or handled, which the sender sees. Needs none of the Message's records. */
async function stateSetTool(reference: string, state: State, by: By, { store, cutoffs }: ToolContext): Promise<ToolOutcome> {
  const row = await store.message(reference, cutoffs);
  if (row === null) return notFound();
  if (row.state !== state) await store.setState(reference, row.state, state, by);
  return stateSet(reference, state);
}

/**
 * antiphon.sender_set: Known, Blocked or no Mark for whoever sent the named
 * Message. The Mark's own reference comes first, so it can be taken back
 * once the Message is gone or can't be read.
 */
async function senderSetTool(reference: string, mark: MarkName, by: By, { store, cutoffs }: ToolContext): Promise<ToolOutcome> {
  const target = await store.markTarget(reference, cutoffs);
  let { subject } = target;
  if (subject === null) {
    if (target.stored === null) return notFound();
    const sender = markedSender(target.stored);
    if (!sender.ok) return sender.error.type === "ChatSender" ? writeRefused("chat_sender") : failed(sender);
    subject = sender.value;
  }
  const { mark: previous } = await store.senderFacts(subject);
  if (previous !== mark) await store.setMark(subject, reference, previous, mark, by);
  return senderSet(reference, mark);
}
