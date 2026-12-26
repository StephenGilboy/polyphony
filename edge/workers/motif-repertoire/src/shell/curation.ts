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
  type ProposalBeside,
  type WithdrawalReason,
  approvalForm,
  audienceChange,
  closeToAgents,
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
  FROM,
  LESSON_CHANGED,
  NO_LESSON,
  NOT_OPEN,
  PROPOSALS_PAGE,
  STORED_ROW,
  audienceAnswer,
  curationFailure,
  declinedAnswer,
  importAnswer,
  nothingOpen,
  ownerOnly,
  proposalAnswer,
  proposalsAnswer,
  storedDuplicates,
  withdrawnAnswer,
} from "../domain/curation.ts";
import { MAX_IMPORT_PROPOSALS, MAX_OPEN_PROPOSALS } from "../domain/limits.ts";
import { TOOL_APPROVE, TOOL_AUDIENCE_SET, TOOL_DECLINE, TOOL_IMPORT, TOOL_PROPOSAL, TOOL_PROPOSALS, TOOL_WITHDRAW } from "../domain/manifest.ts";
import { type RefusedProposal, agentsText, batchTooLarge, importRefused, refusedByForm, refusedProposal, tooManyOpen } from "../domain/refusals.ts";
import { INTERNAL, type ToolOutcome, failure, outcome } from "../domain/tools.ts";
import { type ToolContext, dayOf } from "./reading.ts";
import type { Audiences, NewProposal } from "./storage.ts";

import { approveTool, widenTool } from "./approval.ts";
import { IMPORT, contextFor, linkedRecords } from "./curation-context.ts";

/**
 * The others of `all` than the one at `i`, each reference once and never its
 * own: what the core compares its new Themes with. One reference can stand
 * twice in an import that repeats a Proposal.
 */
function othersThan(i: number, all: readonly ProposalBeside[]): ProposalBeside[] {
  const seen = new Set([all[i]?.[0]]);
  return all.filter(([reference]) => !seen.has(reference) && seen.add(reference));
}

/**
 * repertoire.import: each Proposal through the core's propose (both nets;
 * synthetic refused in production, a new Source label only in D-450's
 * shape and spelling, a new Evidence site only in D-451's shape) and the approval form's link check
 * (CTR-0010's rule). Every one is checked before the answer, so one refused
 * import names them all (REP-0020). Only once all pass, each one's closest
 * Lessons, flag, new Evidence sites, and new Themes and new Source label (compared across the batch);
 * all of them stored in one guarded batch with a log row each, or none.
 * One that is already open is not stored again but named in the answer, so
 * the same call can be repeated (FU-881). Which those are is known only
 * after the write; then the new ones are summarised again, so that they
 * point at the references that are open and not at ones never stored.
 * One with the title or the What we learned of an agent's Proposal refuses the
 * import whole, and one that is only close to an agent's is named (D-465).
 */
async function importTool(ctx: ToolContext, texts: readonly string[], audiences: Audiences): Promise<ToolOutcome> {
  if (texts.length > MAX_IMPORT_PROPOSALS) return batchTooLarge();
  const batch: { stored: string; records: string[]; keys: Pick<NewProposal, "titleKey" | "learnedKey"> }[] = [];
  const beside: ProposalBeside[] = [];
  const refused: RefusedProposal[] = [];
  const [used, inPublic, agents] = await Promise.all([ctx.store.inUse(audiences), ctx.store.inPublic(), ctx.store.agentsTexts()]);
  for (const [i, text] of texts.entries()) {
    const proposed = propose(ctx.config, text, [], used, contextFor(ctx, IMPORT));
    if (!proposed.ok) {
      const one = refusedProposal(i, proposed.error);
      if (one === undefined) return failure(proposed.error);
      refused.push(one);
      continue;
    }
    const stored = proposed.value.stored;
    const linked = await linkedRecords(ctx, stored, audiences);
    if (!linked.ok) return linked.out;
    // CTR-0010's form check, through the core's own form builder: a Proposal
    // that could never be shown in an approval form is refused now, not left
    // for the Owner to find only when approving. It is given what the real
    // form will be, so the two can't answer differently.
    const form = approvalForm(ctx.config, [stored], linked.records, used, inPublic, { made_by: IMPORT, agents }, ctx.environment);
    if (!form.ok) {
      const one = refusedByForm(i, form.error);
      if (one === undefined) return failure(form.error);
      refused.push(one);
      continue;
    }
    batch.push({ stored, records: linked.records, keys: { titleKey: proposed.value.title_key, learnedKey: proposed.value.learned_key } });
    beside.push([proposed.value.reference, linked.themes, linked.label]);
  }
  const [first, ...others] = refused;
  if (first !== undefined) return importRefused([first, ...others]);
  const close = closeToAgents(batch.map((b) => b.stored), agents, ctx.environment);
  if (!close.ok) return failure(close.error);
  const rows: NewProposal[] = [];
  const read: { stored: string; records: string[]; found: string[] }[] = [];
  const summarise = (i: number, p: { stored: string; records: string[]; found: string[] }, all: readonly ProposalBeside[]) =>
    proposalSummary(ctx.config, p.stored, p.records, p.found, used, othersThan(i, all), ctx.environment);
  const summaries: unknown[] = [];
  let loaded = 0;
  for (const [i, { stored, records, keys }] of batch.entries()) {
    const words = duplicateWords(stored, ctx.environment);
    if (!words.ok) return failure(words.error);
    const duplicates = await ctx.store.duplicates(words.value.match);
    const found = await ctx.store.recordsInOrder(duplicates);
    const one = { stored, records, found };
    read.push(one);
    const summary = summarise(i, one, beside);
    if (!summary.ok) return failure(summary.error);
    loaded += records.length + found.length;
    rows.push({ reference: summary.value.reference, stored, securityChange: summary.value.security_change, duplicates, day: dayOf(ctx.now), ...keys });
    summaries.push(summary.value);
  }
  const written = await ctx.store.importProposals(rows, MAX_OPEN_PROPOSALS, ctx.who);
  if (written === "changed") {
    const matches = await ctx.store.agentsMatches(rows);
    return matches.length > 0 ? agentsText(matches) : tooManyOpen();
  }
  const isNew = (i: number): boolean => written[i] === rows[i]?.reference;
  const open = written.flatMap((reference, i) => (isNew(i) ? [] : [{ proposal: i + 1, reference }]));
  const closeTo = close.value.close.flatMap((close_to, i) => (isNew(i) && close_to.length > 0 ? [{ reference: rows[i]?.reference ?? "", close_to }] : []));
  if (open.length === 0) return importAnswer(summaries, open, closeTo, loaded);
  const nowOpen = beside.map(([fresh, themes, label], i): ProposalBeside => [written[i] ?? fresh, themes, label]);
  const stored: unknown[] = [];
  for (const [i, one] of read.entries()) {
    if (!isNew(i)) continue;
    const summary = summarise(i, one, nowOpen);
    if (!summary.ok) return failure(summary.error);
    stored.push(summary.value);
  }
  return importAnswer(stored, open, closeTo, loaded);
}

/** Whose a Proposal is, as the Owner's Tools say it, from the word in its row. */
function fromWhom(madeBy: string): string {
  return madeBy === IMPORT ? FROM.owner : FROM.agents;
}

/** repertoire.proposals: one page of open Proposals, from `firstDay` on if given, as the core summarises them, and whose each is, never their text; new Themes and Source labels are compared across the page. */
async function proposalsTool(ctx: ToolContext, after: string | null, firstDay: string | null, audiences: Audiences): Promise<ToolOutcome> {
  const rows = await ctx.store.openProposals(after, PROPOSALS_PAGE + 1, firstDay);
  const page = rows.slice(0, PROPOSALS_PAGE);
  if (page.length === 0) return nothingOpen(firstDay);
  const read: { stored: string; madeBy: string; records: string[]; found: string[] }[] = [];
  const beside: ProposalBeside[] = [];
  for (const row of page) {
    const duplicates = storedDuplicates(row.duplicates);
    if (duplicates === undefined) return STORED_ROW;
    const linked = await linkedRecords(ctx, row.stored, audiences);
    if (!linked.ok) return linked.out;
    read.push({ stored: row.stored, madeBy: row.madeBy, records: linked.records, found: await ctx.store.recordsInOrder(duplicates) });
    beside.push([row.reference, linked.themes, linked.label]);
  }
  const used = await ctx.store.inUse(audiences);
  const summaries: unknown[] = [];
  let loaded = 0;
  for (const [i, { stored, madeBy, records, found }] of read.entries()) {
    const summary = proposalSummary(ctx.config, stored, records, found, used, othersThan(i, beside), ctx.environment);
    if (!summary.ok) return failure(summary.error);
    loaded += records.length + found.length;
    summaries.push({ ...summary.value, from: fromWhom(madeBy) });
  }
  const next = rows.length > PROPOSALS_PAGE ? (page.at(-1)?.reference ?? null) : null;
  return proposalsAnswer(summaries, next, loaded);
}

/** repertoire.proposal: one open Proposal, framed by the core for a model, and whose it is. */
async function proposalTool(ctx: ToolContext, reference: string, audiences: Audiences): Promise<ToolOutcome> {
  const open = await ctx.store.openProposal(reference);
  if (open === undefined) return outcome(NOT_OPEN, "not_open");
  const linked = await linkedRecords(ctx, open.stored, audiences);
  if (!linked.ok) return linked.out;
  return proposalAnswer(framedProposal(ctx.config, open.stored, linked.records, await ctx.store.inUse(audiences), ctx.environment), fromWhom(open.madeBy), linked.records.length);
}

/**
 * repertoire.decline: the core checks the reason against D-345's set and
 * the stored bytes; one guarded batch closes the Proposal only if it is
 * still open with those bytes. A Proposal closed meanwhile answers as one
 * that was never open. For not_shareable the core gives what is left of it,
 * without its text, to store in its place (D-465).
 */
async function declineTool(ctx: ToolContext, reference: string, reason: string): Promise<ToolOutcome> {
  const stored = (await ctx.store.openProposal(reference))?.stored;
  if (stored === undefined) return outcome(NOT_OPEN, "not_open");
  const declined = decline(stored, reason as DeclineReason, ctx.environment);
  if (!declined.ok) return curationFailure(declined.error);
  const written = await ctx.store.declineProposal(reference, stored, declined.value.reason, declined.value.emptied ?? null, ctx.who);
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
  // Only whether it narrows is read here; a widening form is made in approval.ts, with what public Lessons use.
  const change = audienceChange(ctx.config, read, audience, { themes: [], labels: [], sites: [] }, ctx.environment);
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
      return proposalsTool(ctx, args.after, args.firstDay, audiences);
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
