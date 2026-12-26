// The Owner's two confirming round trips (REP-0005 PR 3), over CTR-0010's
// input-required result: repertoire.approve's Approval form and
// audience_set's widening form. What each reads, in what order, and which
// call judges it; no rule lives here. The forms are repertoire-core's, every
// check of a form, a retry or its answers is Counterpoint's, and every write
// is one guarded D1 batch with its log row (storage.ts).
//
// First call: the request's _meta must declare form elicitation
// (Counterpoint's formElicitationDeclared), else NO_FORMS. The core builds
// the form, Counterpoint checks it, and an Approval request row (a random
// 128-bit handle, the form's requestState) binds it to the Subject, Grant
// and Tool, what it showed and an expiry (FORM_OPEN_MINUTES).
//
// Retry: readRetry, then the claim (one UPDATE ... RETURNING bound to the
// same Subject, Grant and Tool, unused and unexpired), so a handle is used
// once and never by anyone else. The answers are checked against the form
// the row kept, never one rebuilt from the retry. Then each write re-reads
// what it changes, has the core hash it again, and is guarded on exactly
// those bytes, so a decline, a withdraw or a second form in between aborts
// it and nothing is published twice.
import { type ElicitResponse, type FormRequest, checkAnswers, checkInputRequired, formElicitationDeclared, readRetry } from "@polyphony/counterpoint";
import { approval, approvalForm, audienceChange, indexRow, publish, rewiden } from "@polyphony/repertoire";
import {
  ANSWERS_INVALID,
  APPROVE_KEY,
  EXPIRED_SWEEP,
  type FormItem,
  NO_FORMS,
  type PublishedItem,
  type RequestRefs,
  type SkipReason,
  type SkippedItem,
  WIDEN_FIELD,
  WIDEN_KEY,
  approvedAnswer,
  formClosedAnswer,
  formGone,
  formRefused,
  formRequest,
  inputRequired,
  notWidenedAnswer,
  publishRefused,
  sameReferences,
  siteUnconfirmed,
  storedRefs,
  tickedSites,
  waitsForThePage,
} from "../domain/approval.ts";
import { LESSON_CHANGED, NOT_OPEN, NO_LESSON, STORED_ROW, audienceAnswer, curationFailure } from "../domain/curation.ts";
import { FORM_OPEN_MINUTES } from "../domain/limits.ts";
import { TOOL_APPROVE, TOOL_AUDIENCE_SET } from "../domain/manifest.ts";
import { INTERNAL, type ToolOutcome, failure, outcome } from "../domain/tools.ts";
import { IMPORT, contextFor, labelsInUse, linkedRecords, randomHandle } from "./curation-context.ts";
import type { ToolContext } from "./reading.ts";
import type { Audiences, OpenProposal } from "./storage.ts";

/** Whether the request's _meta declares form elicitation (Counterpoint's rule); no _meta, or one that isn't JSON, does not. */
function formsShown(ctx: ToolContext): boolean {
  if (ctx.input.meta === null) return false;
  let meta: unknown;
  try {
    meta = JSON.parse(ctx.input.meta);
  } catch {
    return false;
  }
  const declared = formElicitationDeclared(meta);
  return declared.ok && declared.value;
}

/**
 * Answers `form` as an input-required result under `key`, once
 * Counterpoint's checkInputRequired passes it, and opens its Approval
 * request. Nothing is stored for a form that fails the check, nor when one of
 * the `proposals` it shows is no longer open: then no form is shown.
 */
async function ask(ctx: ToolContext, tool: string, key: string, form: FormRequest, refs: RequestRefs, proposals: readonly string[]): Promise<ToolOutcome> {
  const handle = randomHandle();
  const result = inputRequired(key, form, handle);
  const checked = checkInputRequired(JSON.stringify(result));
  if (!checked.ok) return formRefused(checked.error);
  const opened = await ctx.store.openApprovalRequest(handle, ctx.who, tool, JSON.stringify(refs), proposals, ctx.now + FORM_OPEN_MINUTES * 60, ctx.now, EXPIRED_SWEEP);
  return opened ? outcome(result, "input_required") : outcome(NOT_OPEN, "changed");
}

type Claimed = { readonly ok: true; readonly refs: RequestRefs; readonly response: ElicitResponse | undefined } | { readonly ok: false; readonly out: ToolOutcome };

/**
 * Reads a retry and claims its Approval request for this Subject, Grant
 * and Tool: the row's refs and the response under `key` (none when the
 * client sent no answer for it). Anything else is formGone, its reason in
 * the log only.
 */
async function claim(ctx: ToolContext, tool: string, key: string, requestState: string): Promise<Claimed> {
  const retry = readRetry(requestState, ctx.input.inputResponses ?? "{}");
  if (!retry.ok) return { ok: false, out: formGone(`retry:${retry.error.type}`) };
  const handle = retry.value.request_state;
  const refsText = await ctx.store.claimApprovalRequest(handle, ctx.who, tool, ctx.now);
  if (refsText === undefined) return { ok: false, out: formGone(await ctx.store.unclaimedReason(handle, ctx.who, tool, ctx.now)) };
  const refs = storedRefs(refsText);
  if (refs === undefined) return { ok: false, out: STORED_ROW };
  return { ok: true, refs, response: retry.value.responses[key] };
}

type Checked = { readonly ok: true; readonly values: Readonly<Record<string, unknown>> } | { readonly ok: false; readonly ask: true } | { readonly ok: false; readonly ask: false; readonly out: ToolOutcome };

/** The response checked against the stored form: accepted values, ask again (no answer, or one missing), or a final answer. */
function answersTo(form: FormRequest, response: ElicitResponse | undefined, closed: (how: "declined" | "cancelled") => ToolOutcome): Checked {
  if (response === undefined) return { ok: false, ask: true };
  const answers = checkAnswers(form, response);
  if (!answers.ok) return { ok: false, ask: false, out: ANSWERS_INVALID };
  switch (answers.value.outcome) {
    case "accepted":
      return { ok: true, values: answers.value.values };
    case "missing":
      return { ok: false, ask: true };
    case "invalid":
      return { ok: false, ask: false, out: ANSWERS_INVALID };
    default:
      return { ok: false, ask: false, out: closed(answers.value.outcome) };
  }
}

/** repertoire.approve: the Approval form (first call) or the Owner's answer to it (retry). */
export async function approveTool(ctx: ToolContext, references: readonly string[], audiences: Audiences): Promise<ToolOutcome> {
  const requestState = ctx.input.requestState;
  if (requestState === null) return askApproval(ctx, references, audiences);
  const claimed = await claim(ctx, TOOL_APPROVE, APPROVE_KEY, requestState);
  if (!claimed.ok) return claimed.out;
  if (claimed.refs.kind !== "approve" || !sameReferences(claimed.refs.items, references)) return formGone("other_refs");
  const checked = answersTo(claimed.refs.form, claimed.response, formClosedAnswer);
  if (!checked.ok) return checked.ask ? askApproval(ctx, references, audiences) : checked.out;
  const published: PublishedItem[] = [];
  const skipped: SkippedItem[] = [];
  for (const item of claimed.refs.items) {
    const done = await approveOne(ctx, item, checked.values, audiences);
    if (typeof done === "string") skipped.push({ reference: item.reference, reason: done });
    else if ("known" in done) skipped.push(useKnownLabel(item.reference, done.known));
    else if ("id" in done) published.push(done);
    else return done;
  }
  return approvedAnswer(published, skipped);
}

/** The Audience asked about before the Owner has chosen one: only `same_as` is read from that answer, which holds under any. */
const ANY_AUDIENCE = "owner";

/** The Proposal skipped because its Source label is another spelling of a known one (D-450): it says which. */
function useKnownLabel(reference: string, known: string): SkippedItem {
  return { reference, reason: "use_known_label", known };
}

/**
 * The Approval form for open Proposals `references`, each read as stored
 * with the Lessons it links to. One whose Source label is another spelling
 * of a known one could never be published, so it is answered as skipped,
 * with the known label, and no form is made. One an agent handed in is
 * answered first of all, whatever the client: it waits for the page (D-465).
 */
async function askApproval(ctx: ToolContext, references: readonly string[], audiences: Audiences): Promise<ToolOutcome> {
  const open = new Map<string, OpenProposal | undefined>();
  for (const reference of references) open.set(reference, await ctx.store.openProposal(reference));
  const waiting = references.filter((reference) => (open.get(reference)?.madeBy ?? IMPORT) !== IMPORT);
  if (waiting.length > 0) return waitsForThePage(waiting);
  if (!formsShown(ctx)) return NO_FORMS;
  const labels = await labelsInUse(ctx, audiences);
  const stored: string[] = [];
  const respelled: SkippedItem[] = [];
  const records = new Set<string>();
  for (const reference of references) {
    const s = open.get(reference)?.stored;
    if (s === undefined) return outcome(NOT_OPEN, "not_open");
    const linked = await linkedRecords(ctx, s, audiences);
    if (!linked.ok) return linked.out;
    const now = approval(ctx.config, s, ANY_AUDIENCE, linked.records, labels, ctx.environment);
    if (!now.ok) return failure(now.error);
    if (now.value.source.check === "same_as") respelled.push(useKnownLabel(reference, now.value.source.known));
    stored.push(s);
    for (const r of linked.records) records.add(r);
  }
  if (respelled.length > 0) return approvedAnswer([], respelled);
  const form = approvalForm(ctx.config, stored, [...records], await ctx.store.inUse(audiences), await ctx.store.inPublic(), { made_by: IMPORT, agents: await ctx.store.agentsTexts() }, ctx.environment);
  if (!form.ok) return failure(form.error);
  const request = formRequest(form.value);
  return ask(ctx, TOOL_APPROVE, APPROVE_KEY, request, { kind: "approve", items: form.value.items, form: request }, references);
}

/**
 * One Proposal of an accepted Approval form: published (the Lesson), or
 * why not. Re-read now, its bytes must hash (the core's) to what the form
 * showed; the security and Source ticks are the Owner's own from the form,
 * and one the form had no box for is never ticked for them. A site is
 * confirmed by the name and kind its box had, and whether that is enough now is
 * publish's to say (D-451).
 * The labels and sites in use are read again too, so one that became new or
 * known while the form was open is judged as it is now.
 */
async function approveOne(ctx: ToolContext, item: FormItem, values: Readonly<Record<string, unknown>>, audiences: Audiences): Promise<PublishedItem | SkipReason | { readonly known: string } | ToolOutcome> {
  if (values[item.publish] !== true) return "not_ticked";
  const audience = values[item.audience];
  if (typeof audience !== "string") return "not_ticked";
  const ticked = (box: string | null | undefined): boolean => typeof box === "string" && values[box] === true;
  const open = await ctx.store.openProposal(item.reference);
  if (open === undefined) return "changed";
  const { stored, madeBy } = open;
  if (madeBy !== IMPORT) return "handed_in_by_agent";
  const linked = await linkedRecords(ctx, stored, audiences);
  if (!linked.ok) return linked.out;
  const labels = await labelsInUse(ctx, audiences);
  // Only the stored bytes' hash is read, which no Theme's or site's becoming known changes, nor an agent's text, so none are passed.
  const again = approvalForm(ctx.config, [stored], linked.records, { themes: [], labels: labels.used, sites: [] }, { themes: [], labels: labels.public, sites: [] }, { made_by: madeBy, agents: [] }, ctx.environment);
  if (!again.ok || again.value.items[0]?.stored_sha256 !== item.stored_sha256) return "changed";
  const approved = approval(ctx.config, stored, audience, linked.records, labels, ctx.environment);
  if (!approved.ok) return failure(approved.error);
  const { source } = approved.value;
  if (source.check === "same_as") return { known: source.known };
  const security = ticked(item.security);
  const sourceTicked = ticked(item.source);
  const confirmed = tickedSites(item.sites, values);
  if (approved.value.security_change && !security) return "security_unconfirmed";
  if (source.check === "confirm" && !sourceTicked) return "source_unconfirmed";
  const lesson = publish(ctx.config, stored, audience, { hash: approved.value.hash, security, source: sourceTicked, sites: confirmed }, linked.records, labels, contextFor(ctx, madeBy));
  if (!lesson.ok) return publishRefused(lesson.error);
  const row = indexRow(lesson.value.stored_record, ctx.environment);
  if (!row.ok) return failure(row.error);
  if (row.value.id !== lesson.value.id) return outcome(INTERNAL, "id_changed");
  const written = await ctx.store.approveProposal(item.reference, stored, lesson.value.stored_record, row.value, ctx.who);
  if (written === "changed") return "changed";
  return { reference: item.reference, id: lesson.value.id, audience };
}

/**
 * audience_set widening Lesson `id` to `audience`: the widening form (first
 * call, from the core's audience_change) or the Owner's answer (retry).
 * Read is the stored Record the first call already read.
 */
export async function widenTool(ctx: ToolContext, id: string, audience: string, audiences: Audiences, read: string | undefined): Promise<ToolOutcome> {
  const requestState = ctx.input.requestState;
  if (requestState === null) return askWiden(ctx, id, audience, read);
  const claimed = await claim(ctx, TOOL_AUDIENCE_SET, WIDEN_KEY, requestState);
  if (!claimed.ok) return claimed.out;
  const refs = claimed.refs;
  if (refs.kind !== "widen" || refs.lesson !== id || refs.audience !== audience) return formGone("other_refs");
  const checked = answersTo(refs.form, claimed.response, (how) => notWidenedAnswer(id, how));
  if (!checked.ok) return checked.ask ? askWiden(ctx, id, audience, await ctx.store.record(id, audiences)) : checked.out;
  if (checked.values[WIDEN_FIELD] !== true) return notWidenedAnswer(id, "not_ticked");
  // Re-read now: the core says again what the change is, and its hash of
  // the bytes must be the one the form was made from. What public
  // Lessons use is read again too: a Source label or a site that none shows any
  // more must have been named in the form that was answered. Whether the ticked
  // sites are enough is rewiden's to say (D-451).
  const now = await ctx.store.record(id, audiences);
  if (now === undefined) return outcome(NO_LESSON, "not_found");
  const inPublic = await ctx.store.inPublic();
  const change = audienceChange(ctx.config, now, audience, inPublic, ctx.environment);
  if (!change.ok) return curationFailure(change.error);
  if (change.value.change !== "widens" || change.value.form.record_sha256 !== refs.record_sha256) return LESSON_CHANGED;
  if (change.value.form.names_source && refs.names_source !== true) return notWidenedAnswer(id, "source_unconfirmed");
  const widened = rewiden(ctx.config, now, audience, { hash: refs.hash, sites: tickedSites(refs.sites, checked.values) }, inPublic, ctx.environment);
  if (!widened.ok) return siteUnconfirmed(widened.error) ? notWidenedAnswer(id, "site_unconfirmed") : curationFailure(widened.error);
  const row = indexRow(widened.value.stored_record, ctx.environment);
  if (!row.ok) return failure(row.error);
  if (row.value.id !== id) return outcome(INTERNAL, "id_changed");
  const written = await ctx.store.rewriteLesson(id, now, widened.value.stored_record, row.value, ctx.who, "audience_set", audience);
  return written === "changed" ? LESSON_CHANGED : audienceAnswer(id, audience, true);
}

/** The widening form for the Lesson's stored Record as read. */
async function askWiden(ctx: ToolContext, id: string, audience: string, read: string | undefined): Promise<ToolOutcome> {
  if (read === undefined) return outcome(NO_LESSON, "not_found");
  if (!formsShown(ctx)) return NO_FORMS;
  const change = audienceChange(ctx.config, read, audience, await ctx.store.inPublic(), ctx.environment);
  if (!change.ok) return curationFailure(change.error);
  if (change.value.change !== "widens") return LESSON_CHANGED;
  const f = change.value.form;
  const request = formRequest(f);
  const refs: RequestRefs = { kind: "widen", lesson: id, audience, record_sha256: f.record_sha256, hash: f.hash, names_source: f.names_source, ...(f.sites === undefined ? {} : { sites: f.sites }), form: request };
  return ask(ctx, TOOL_AUDIENCE_SET, WIDEN_KEY, request, refs, []);
}
