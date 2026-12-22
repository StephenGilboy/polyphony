// The Owner's curation Tools' flows (REP-0005): import, the open Proposals
// list, one Proposal framed, decline, withdraw and audience_set; approve
// and widening's forms are approval.ts's. What each reads, in what order,
// and which package call judges it. No rule lives here: every decision is
// repertoire-core's (through @polyphony/repertoire), every answer is mapped
// by domain/curation.ts, and every write is one guarded D1 batch with its
// log rows (storage.ts).
//
// Who may curate is decided before this file runs anything (curationTool):
// Counterpoint has checked repertoire:curate, and the core's search_scope
// must answer every Audience, which it does for the Owner alone. Nothing is
// read from D1 before that.
import {
  type DeclineReason,
  type WithdrawalReason,
  approvalForm,
  audienceChange,
  checkConfig,
  decline,
  duplicateWords,
  framedProposal,
  indexRow,
  propose,
  proposalSummary,
  searchScope,
  withdraw,
} from "@polyphony/repertoire";
import { type Args } from "../domain/args.ts";
import {
  LESSON_CHANGED,
  NO_LESSON,
  NOT_OPEN,
  PROPOSALS_PAGE,
  STORED_ROW,
  audienceAnswer,
  batchTooLarge,
  curationFailure,
  declinedAnswer,
  importAnswer,
  importFormRefused,
  importRefused,
  ownerOnly,
  proposalAnswer,
  proposalsAnswer,
  storedDuplicates,
  tooManyOpen,
  withdrawnAnswer,
} from "../domain/curation.ts";
import { TOOL_APPROVE, TOOL_AUDIENCE_SET, TOOL_DECLINE, TOOL_IMPORT, TOOL_PROPOSAL, TOOL_PROPOSALS, TOOL_WITHDRAW } from "../domain/manifest.ts";
import { INTERNAL, type ToolOutcome, failure, outcome } from "../domain/tools.ts";
import { type ToolContext, dayOf } from "./reading.ts";
import type { Audiences, NewProposal } from "./storage.ts";

import { approveTool, widenTool } from "./approval.ts";
import { contextFor, linkedRecords } from "./curation-context.ts";

/**
 * repertoire.import: each Proposal through the core's propose (both nets;
 * synthetic refused in production), then its closest Lessons and flag,
 * then the approval form's link check (CTR-0010's rule);
 * all of them stored in one guarded batch with a log row each, or none.
 * One that is already open is not stored again but named in the answer, so
 * the same call can be repeated (FU-881).
 */
async function importTool(ctx: ToolContext, texts: readonly string[], audiences: Audiences): Promise<ToolOutcome> {
  const config = checkConfig(ctx.config, ctx.environment);
  if (!config.ok) return failure(config.error);
  if (texts.length > config.value.max_import_batch) return batchTooLarge(config.value.max_import_batch);
  const rows: NewProposal[] = [];
  const summaries: unknown[] = [];
  let loaded = 0;
  for (const [i, text] of texts.entries()) {
    const proposed = propose(ctx.config, text, [], contextFor(ctx));
    if (!proposed.ok) return importRefused(i, proposed.error);
    const stored = proposed.value.stored;
    const linked = await linkedRecords(ctx, stored, audiences);
    if (!linked.ok) return linked.out;
    const words = duplicateWords(stored, ctx.environment);
    if (!words.ok) return failure(words.error);
    const duplicates = await ctx.store.duplicates(words.value.match);
    const found = await ctx.store.recordsInOrder(duplicates);
    const summary = proposalSummary(ctx.config, stored, linked.records, found, ctx.environment);
    if (!summary.ok) return failure(summary.error);
    // CTR-0010's form check, through the core's own form builder: a Proposal
    // that could never be shown in an approval form is refused now, not left
    // for the Owner to find only when approving.
    const form = approvalForm(ctx.config, [stored], linked.records, ctx.environment);
    if (!form.ok) return importFormRefused(i, form.error);
    loaded += linked.records.length + found.length;
    rows.push({ reference: summary.value.reference, stored, securityChange: summary.value.security_change, duplicates, day: dayOf(ctx.now) });
    summaries.push(summary.value);
  }
  const written = await ctx.store.importProposals(rows, config.value.max_open_proposals, ctx.who);
  if (written === "changed") return tooManyOpen(config.value.max_open_proposals);
  const isNew = (i: number): boolean => written[i] === rows[i]?.reference;
  const open = written.flatMap((reference, i) => (isNew(i) ? [] : [{ proposal: i + 1, reference }]));
  return importAnswer(summaries.filter((_, i) => isNew(i)), open, loaded);
}

/** repertoire.proposals: one page of open Proposals as the core summarises them, never their text. */
async function proposalsTool(ctx: ToolContext, after: string | null, audiences: Audiences): Promise<ToolOutcome> {
  const rows = await ctx.store.openProposals(after, PROPOSALS_PAGE + 1);
  const page = rows.slice(0, PROPOSALS_PAGE);
  const summaries: unknown[] = [];
  let loaded = 0;
  for (const row of page) {
    const duplicates = storedDuplicates(row.duplicates);
    if (duplicates === undefined) return STORED_ROW;
    const linked = await linkedRecords(ctx, row.stored, audiences);
    if (!linked.ok) return linked.out;
    const found = await ctx.store.recordsInOrder(duplicates);
    const summary = proposalSummary(ctx.config, row.stored, linked.records, found, ctx.environment);
    if (!summary.ok) return failure(summary.error);
    loaded += linked.records.length + found.length;
    summaries.push(summary.value);
  }
  const next = rows.length > PROPOSALS_PAGE ? (page.at(-1)?.reference ?? null) : null;
  return proposalsAnswer(summaries, next, loaded);
}

/** repertoire.proposal: one open Proposal, framed by the core for a model. */
async function proposalTool(ctx: ToolContext, reference: string, audiences: Audiences): Promise<ToolOutcome> {
  const stored = await ctx.store.openProposal(reference);
  if (stored === undefined) return outcome(NOT_OPEN, "not_open");
  const linked = await linkedRecords(ctx, stored, audiences);
  if (!linked.ok) return linked.out;
  return proposalAnswer(framedProposal(ctx.config, stored, linked.records, ctx.environment), linked.records.length);
}

/**
 * repertoire.decline: the core checks the reason against D-345's set and
 * the stored bytes; one guarded batch closes the Proposal only if it is
 * still open with those bytes. A Proposal closed meanwhile answers as one
 * that was never open.
 */
async function declineTool(ctx: ToolContext, reference: string, reason: string): Promise<ToolOutcome> {
  const stored = await ctx.store.openProposal(reference);
  if (stored === undefined) return outcome(NOT_OPEN, "not_open");
  const declined = decline(stored, reason as DeclineReason, ctx.environment);
  if (!declined.ok) return curationFailure(declined.error);
  const written = await ctx.store.declineProposal(reference, stored, declined.value.reason, ctx.who);
  if (written === "changed") return outcome(NOT_OPEN, "changed");
  return declinedAnswer(reference, declined.value.reason);
}

/** Stores a Lesson's new Record over the exact bytes read, guarded; the index row is the core's. */
async function rewrite(ctx: ToolContext, id: string, read: string, record: string, action: "withdraw" | "audience_set", detail: string): Promise<ToolOutcome | null> {
  const row = indexRow(record, ctx.environment);
  if (!row.ok) return failure(row.error);
  // The core keeps a Lesson's id through withdraw and audience_change; a row for another id is never written.
  if (row.value.id !== id) return outcome(INTERNAL, "id_changed");
  const written = await ctx.store.rewriteLesson(id, read, record, row.value, ctx.who, action, detail);
  return written === "changed" ? LESSON_CHANGED : null;
}

/** repertoire.withdraw: the core's tombstone (D-344) stored over the published Record, guarded so a tombstone is never written twice. */
async function withdrawTool(ctx: ToolContext, id: string, reason: string, audiences: Audiences): Promise<ToolOutcome> {
  const read = await ctx.store.record(id, audiences);
  if (read === undefined) return outcome(NO_LESSON, "not_found");
  const tombstone = withdraw(read, reason as WithdrawalReason, dayOf(ctx.now), ctx.environment);
  if (!tombstone.ok) return curationFailure(tombstone.error);
  return (await rewrite(ctx, id, read, tombstone.value.stored_record, "withdraw", reason)) ?? withdrawnAnswer(id);
}

/**
 * repertoire.audience_set: the core says whether the change narrows (store
 * its Record at once, guarded) or widens (the Owner confirms the exact text
 * again in the widening form, approval.ts).
 */
async function audienceSetTool(ctx: ToolContext, id: string, audience: string, audiences: Audiences): Promise<ToolOutcome> {
  // A retry answers a widening form: its Approval request is claimed first.
  if (ctx.input.requestState !== null) return widenTool(ctx, id, audience, audiences, undefined);
  const read = await ctx.store.record(id, audiences);
  if (read === undefined) return outcome(NO_LESSON, "not_found");
  const change = audienceChange(read, audience, ctx.environment);
  if (!change.ok) return curationFailure(change.error);
  if (change.value.change !== "narrows") return widenTool(ctx, id, audience, audiences, read);
  if (!change.value.changed) return audienceAnswer(id, audience, false);
  return (await rewrite(ctx, id, read, change.value.stored_record, "audience_set", audience)) ?? audienceAnswer(id, audience, true);
}

/** The curation Tools' Args. */
export type CurationArgs = Exclude<Args, { tool: "repertoire.themes" | "repertoire.search" | "repertoire.read" }>;

/**
 * Runs one curation Tool: first who may curate (the core's Viewer for the
 * caller must be the Owner's, else the fixed refusal; an unusable Owner
 * value is unavailable), before any storage is read.
 */
export async function curationTool(args: CurationArgs, ctx: ToolContext): Promise<ToolOutcome> {
  const scope = searchScope(ctx.caller);
  if (!scope.ok) return failure(scope.error);
  const refused = ownerOnly(scope.value.audiences);
  if (refused !== null) return refused;
  const audiences: Audiences = scope.value.audiences;
  switch (args.tool) {
    case TOOL_IMPORT:
      return importTool(ctx, args.proposals, audiences);
    case TOOL_PROPOSALS:
      return proposalsTool(ctx, args.after, audiences);
    case TOOL_PROPOSAL:
      return proposalTool(ctx, args.reference, audiences);
    case TOOL_DECLINE:
      return declineTool(ctx, args.reference, args.reason);
    case TOOL_WITHDRAW:
      return withdrawTool(ctx, args.id, args.reason, audiences);
    case TOOL_AUDIENCE_SET:
      return audienceSetTool(ctx, args.id, args.audience, audiences);
    case TOOL_APPROVE:
      return approveTool(ctx, args.references, audiences);
  }
}
