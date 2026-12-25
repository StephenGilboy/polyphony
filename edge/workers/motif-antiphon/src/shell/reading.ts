// The Owner's reads' flows (ANT-0006 PR 3). Reached only once the pipeline
// has seen the Owner's Subject. Every record goes to antiphon-core as stored.
import { type InEffect, type Result, deletionDay, inboxEntry, ownerView } from "@polyphony/antiphon";
import {
  type InboxFilter,
  type InboxRow,
  type MarkPlace,
  type ReadArgs,
  copiesOf,
  inboxAnswer,
  inboxRow,
  messageAnswer,
  messageUnreadable,
  notificationOf,
  pageOf,
  sameCopies,
  sendersAnswer,
  unreadable,
} from "../domain/inbox.ts";
import { TOOL_INBOX, TOOL_MESSAGE, TOOL_SENDERS } from "../domain/names.ts";
import { notFound } from "../domain/owner.ts";
import { type ToolOutcome, internal } from "../domain/tools.ts";
import type { StoredRow } from "./storage.ts";
import type { ToolContext } from "./tools.ts";

export async function runReadTool(args: ReadArgs, ctx: ToolContext): Promise<ToolOutcome> {
  try {
    switch (args.tool) {
      case TOOL_INBOX:
        return await inboxTool(args, ctx);
      case TOOL_MESSAGE:
        return await messageTool(args.reference, ctx);
      case TOOL_SENDERS:
        return await sendersTool(args.after, ctx);
    }
  } catch {
    return internal("store");
  }
}

/** The core itself failed, which says nothing about the record. */
const broke = (r: Result<unknown>): boolean => !r.ok && r.error.type === "Internal";

/**
 * antiphon.inbox. The order and the filters come from the copies SQL can
 * use; what a row says always comes from the records. A copy that disagrees
 * is put right for the next call.
 */
async function inboxTool(filter: InboxFilter, { store, cutoffs }: ToolContext): Promise<ToolOutcome> {
  const { page, last } = pageOf(await store.inbox(filter, cutoffs));
  const rows: InboxRow[] = [];
  let drift = false;
  for (const row of page) {
    const entry = inboxEntry(row.stored, row.triage, row.correction);
    if (broke(entry)) return internal("inbox_entry");
    if (!entry.ok) {
      rows.push(unreadable(row.reference));
      continue;
    }
    const day = spamDay(row, entry.value.in_effect);
    if (!day.ok) return internal("deletion_day");
    rows.push(inboxRow(row, entry.value, day.value));
    const copies = copiesOf(entry.value.in_effect);
    if (sameCopies(copies, { priority: row.priority, category: row.category, tags: JSON.parse(row.tags) as string[] })) continue;
    drift = true;
    // Refused when a record has changed since: whoever changed it wrote the
    // copies. Any other failure leaves the drift for the next call.
    await store.repairCopies(row.reference, row, copies).catch(() => undefined);
  }
  return inboxAnswer(rows, last, drift);
}

/** The day a Spam Message is due to be deleted, so the Owner sees how long there is to undo it; null for any other. */
function spamDay(row: StoredRow, now: InEffect): Result<number | null> {
  return now.priority.value === "spam" ? deletionDay(row.minute, row.handled_minute, row.state === "handled", row.spam_minute) : { ok: true, value: null };
}

/** antiphon.message: one Message in full. Changes nothing, so its sender isn't told it was read. */
async function messageTool(reference: string, { store, cutoffs }: ToolContext): Promise<ToolOutcome> {
  const row = await store.message(reference, cutoffs);
  if (row === null) return notFound();
  // Labels come from the version that has the form it was answered on.
  // Without one that can be read, the current one gives the Answers unlabelled.
  const view = viewWith(row.form_vocabulary, row) ?? viewWith(await store.vocabulary(), row);
  if (view === null) return messageUnreadable(row.reference);
  if (!view.ok) return broke(view) ? internal("owner_view") : messageUnreadable(row.reference);
  const day = spamDay(row, view.value.in_effect);
  if (!day.ok) return internal("deletion_day");
  return messageAnswer(row, day.value, notificationOf(row.plan, row.sent_at), view.value);
}

/** The whole Message by this Vocabulary, or null when there is none or the core refuses it. */
function viewWith(vocabulary: string | null, row: StoredRow): ReturnType<typeof ownerView> | null {
  if (vocabulary === null) return null;
  const view = ownerView(vocabulary, row.stored, row.triage, row.correction);
  return !view.ok && view.error.type === "Refused" ? null : view;
}

/** antiphon.senders: every Mark, by the reference it was set through. Never a SubjectId. */
async function sendersTool(after: MarkPlace | undefined, ctx: ToolContext): Promise<ToolOutcome> {
  const { page, last } = pageOf(await ctx.store.marks(after, ctx.cutoffs));
  let someUnreadable = false;
  const marks = page.map((m) => {
    const entry = m.stored === null ? null : inboxEntry(m.stored, null, null);
    if (entry !== null && !entry.ok) someUnreadable = true;
    return { ...m, name: entry?.ok ? entry.value.stated.name : undefined };
  });
  return sendersAnswer(marks, last, someUnreadable);
}
