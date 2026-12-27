// What the Owner's two confirming forms answer (REP-0005 PR 3): approve's
// Approval form and audience_set's widening form, over CTR-0010's
// input-required result. Pure, and imports no WASM package. The forms
// themselves are repertoire-core's (approval_form, audience_change's
// widen_form) and every check of a form or its answers is Counterpoint's
// (checkInputRequired, readRetry, checkAnswers); these builders only move
// the core's form into the Contract's form shape, and map outcomes to fixed
// words.
import type { AnyToolResult, CounterpointError, FormField, FormRequest } from "@polyphony/counterpoint";
import type { BindingError, ConfirmedSiteWire } from "@polyphony/repertoire";
import { FIXES } from "./refusals.ts";
import { type ToolOutcome, okAnswer, outcome } from "./tools.ts";

/** The input key of the Approval form in the input-required result. */
export const APPROVE_KEY = "approve";

/** The input key of the widening form. */
export const WIDEN_KEY = "widen";

/** The box the widening form asks for (the core's widen_form). */
export const WIDEN_FIELD = "widen";

/** How many expired Approval requests one new form deletes (the Worker has no cron). */
export const EXPIRED_SWEEP = 20;

/** The two kinds of field the core's forms hold: a boolean, or a titled single choice. */
type CoreField =
  | { readonly type: "boolean"; readonly title: string; readonly description?: string | null; readonly default: boolean }
  | { readonly type: "string"; readonly title: string; readonly default: string; readonly oneOf: readonly { readonly const: string; readonly title: string }[] };

/** A form as the core builds it: the message, and a flat object of fields, all required. */
export type CoreForm = {
  readonly message: string;
  readonly requested_schema: { readonly properties: Readonly<Record<string, CoreField>>; readonly required: readonly string[] };
};

/**
 * The core's form in the Contract's form shape (CTR-0010): each boolean a
 * boolean with its description if it has one, each titled single choice a
 * `choice` with the same values, titles and default. Nothing is added, dropped or reworded; Counterpoint's
 * checkInputRequired checks the result.
 */
export function formRequest(form: CoreForm): FormRequest {
  const fields: Record<string, FormField> = {};
  for (const [name, f] of Object.entries(form.requested_schema.properties)) {
    fields[name] =
      f.type === "boolean"
        ? { type: "boolean", title: f.title, ...(typeof f.description === "string" ? { description: f.description } : {}), default: f.default }
        : { type: "choice", title: f.title, options: f.oneOf.map((o) => ({ value: o.const, title: o.title })), default: f.default };
  }
  return { message: form.message, fields, required: [...form.requested_schema.required] };
}

/** The input-required result asking `form` under `key`, with the Approval request's handle as its requestState. */
export function inputRequired(key: string, form: FormRequest, handle: string): AnyToolResult {
  return { kind: "input_required", requests: { [key]: form }, request_state: handle };
}

/** One Evidence site's box in an Approval or widening form: `kind` is what the box said of the site, and all that a tick in it confirms. */
export type FormSite = ConfirmedSiteWire & { readonly field: string };

/** One Proposal of an Approval form as the core described it: its reference, the SHA-256 of its stored bytes, and its field names. */
export type FormItem = {
  readonly reference: string;
  readonly stored_sha256: string;
  readonly publish: string;
  readonly audience: string;
  readonly security?: string | null;
  /** The Source label's own box, if the form had one. A row stored before D-450 names none, which counts as not ticked. */
  readonly source?: string | null;
  /** Each Evidence site that had its own box (D-451), by its name. A row stored before then has none, so it confirms none. */
  readonly sites?: readonly FormSite[];
  readonly security_change: boolean;
};

/**
 * What an Approval request row keeps (its `refs` column): what the form
 * showed and the form itself, so the answers are checked against the form
 * the Worker built, never one rebuilt from the retry (CTR-0010).
 */
export type RequestRefs =
  | { readonly kind: "approve"; readonly items: readonly FormItem[]; readonly form: FormRequest }
  | { readonly kind: "widen"; readonly lesson: string; readonly audience: string; readonly record_sha256: string; readonly hash: string; readonly names_source?: boolean; readonly sites?: readonly FormSite[]; readonly form: FormRequest };

function isString(v: unknown): v is string {
  return typeof v === "string";
}

function isOptionalString(v: unknown): boolean {
  return v === undefined || v === null || isString(v);
}

function isSite(v: unknown): v is FormSite {
  const s = (v ?? {}) as Record<string, unknown>;
  return isString(s.site) && isString(s.field) && (s.kind === "new" || s.kind === "not_public");
}

/** The site boxes a row kept, or none: a row stored before its form had any. */
function isSites(v: unknown): v is readonly FormSite[] | undefined {
  return v === undefined || (Array.isArray(v) && v.every(isSite));
}

function isItem(v: unknown): v is FormItem {
  if (v === null || typeof v !== "object") return false;
  const i = v as Record<string, unknown>;
  return (
    isString(i.reference) &&
    isString(i.stored_sha256) &&
    isString(i.publish) &&
    isString(i.audience) &&
    isOptionalString(i.security) &&
    isOptionalString(i.source) &&
    isSites(i.sites) &&
    typeof i.security_change === "boolean"
  );
}

function isForm(v: unknown): v is FormRequest {
  if (v === null || typeof v !== "object") return false;
  const f = v as Record<string, unknown>;
  return isString(f.message) && f.fields !== null && typeof f.fields === "object" && !Array.isArray(f.fields);
}

/** A stored `refs` column as the Worker wrote it, else none (the row is not as written). */
export function storedRefs(text: string): RequestRefs | undefined {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (v === null || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  if (!isForm(r.form)) return undefined;
  if (r.kind === "approve") return Array.isArray(r.items) && r.items.length > 0 && r.items.every(isItem) ? (v as RequestRefs) : undefined;
  if (r.kind === "widen") return isString(r.lesson) && isString(r.audience) && isString(r.record_sha256) && isString(r.hash) && (r.names_source === undefined || typeof r.names_source === "boolean") && isSites(r.sites) ? (v as RequestRefs) : undefined;
  return undefined;
}

/** The sites whose own boxes the Owner ticked, each by the name and kind the form's row kept: all that a tick confirms (D-451). */
export function tickedSites(sites: readonly FormSite[] | undefined, values: Readonly<Record<string, unknown>>): ConfirmedSiteWire[] {
  return (sites ?? []).filter((s) => values[s.field] === true).map(({ site, kind }) => ({ site, kind }));
}

/** Whether an approve retry names exactly the references its form was made for, in the same order. */
export function sameReferences(items: readonly FormItem[], references: readonly string[]): boolean {
  return items.length === references.length && items.every((item, i) => item.reference === references[i]);
}

/** A client whose request doesn't declare form elicitation (claude.ai, Cowork): refused, nothing written. */
export const NO_FORMS: ToolOutcome = Object.freeze(
  outcome({ kind: "err", code: "unavailable", message: "This needs a client that shows forms, such as Claude Code. Nothing was written." }, "no_elicitation"),
);

/** A text whose form would pass CTR-0010's limits: refused, nothing written. Only an extreme Proposal reaches it (long links, many line breaks); import takes it. */
export const TOO_LONG_FOR_A_FORM: ToolOutcome = Object.freeze(
  outcome(
    { kind: "err", code: "invalid_arguments", message: "That text doesn't fit in a form. Nothing was written." },
    "too_long_for_a_form",
  ),
);

/** The form refusals that mean "too much for one form", the rest being a fault of the Worker's own. */
const TOO_LARGE: ReadonlySet<string> = new Set(["message_too_long", "field_count", "too_large"]);

/** Counterpoint's refusal of a form the Worker built: too large is TOO_LONG_FOR_A_FORM, anything else internal. */
export function formRefused(error: CounterpointError): ToolOutcome {
  if (error.type === "InputRequiredTooLarge") return TOO_LONG_FOR_A_FORM;
  if (error.type === "InvalidForm" && TOO_LARGE.has(error.detail.why)) return TOO_LONG_FOR_A_FORM;
  return outcome({ kind: "err", code: "internal", message: "internal" }, `form:${error.type === "InvalidForm" ? error.detail.why : error.type}`);
}

/**
 * A retry whose requestState is not a live handle issued to this Subject,
 * Grant and Tool for these references (unknown, used, expired, malformed):
 * one fixed answer, the reason in the log only. Nothing written.
 */
export function formGone(reason: string): ToolOutcome {
  return outcome({ kind: "err", code: "invalid_arguments", message: "That form is no longer open. Nothing was written; ask again." }, reason);
}

/** Answers that don't fit the form the Worker stored (a wrong type, a choice it didn't offer): nothing written. */
export const ANSWERS_INVALID: ToolOutcome = Object.freeze(
  outcome({ kind: "err", code: "invalid_arguments", message: "The answers didn't fit the form. Nothing was written; ask again." }, "invalid_answers"),
);

/** Why an approved form's Proposal was not published: the reason words the answer uses. */
export type SkipReason = "not_ticked" | "changed" | "security_unconfirmed" | "source_unconfirmed" | "site_unconfirmed" | "handed_in_by_agent" | "refused";

export type PublishedItem = { readonly reference: string; readonly id: string; readonly audience: string };
/** A Proposal not published. `use_known_label` gives the known label that its Source label is another spelling of. */
export type SkippedItem =
  | { readonly reference: string; readonly reason: SkipReason }
  | { readonly reference: string; readonly reason: "use_known_label"; readonly known: string };

/** Whether publish or rewiden refused for a site without its own tick (D-451): the core's rule alone. */
export function siteUnconfirmed(error: BindingError): boolean {
  return error.type === "Refused" && error.detail.problems.some((p) => p.rule === "site_unconfirmed");
}

/** Why publish refused a Proposal after the Worker's own checks: a site without its own tick, or anything else. */
export function publishRefused(error: BindingError): SkipReason {
  return siteUnconfirmed(error) ? "site_unconfirmed" : "refused";
}

/** repertoire.approve after the Owner's answer, or with no form when a Source label needs the known spelling first: the Lessons published and the Proposals skipped, each with its reason. */
export function approvedAnswer(published: readonly PublishedItem[], skipped: readonly SkippedItem[]): ToolOutcome {
  const n = published.length;
  return outcome(okAnswer({ published, skipped }), null, { items: n, hits: 0, appended: n, synced: 0 });
}

/** repertoire.approve for Proposals an agent handed in: no form is made, and each waits for the page (D-465). */
export function waitsForThePage(references: readonly string[]): ToolOutcome {
  const reason = "handed_in_by_agent";
  const note = `${FIXES[reason]} Nothing was written.`;
  return outcome(okAnswer({ published: [], skipped: references.map((reference) => ({ reference, reason })), note }), reason);
}

/** The Owner declined or cancelled a form: nothing written. */
export function formClosedAnswer(how: "declined" | "cancelled"): ToolOutcome {
  return outcome(okAnswer({ published: [], skipped: [], note: `The form was ${how}. Nothing was written.` }), how);
}

const NOT_WIDENED = "Not widened. Nothing was written.";

/** Why a widening wrote nothing, each with its sentence. */
const NOT_WIDENED_NOTES = {
  not_ticked: NOT_WIDENED,
  declined: NOT_WIDENED,
  cancelled: NOT_WIDENED,
  source_unconfirmed: "Not widened: no public Lesson shows its Source label any more, and the form didn't name it. Nothing was written; ask again for a form that does.",
  site_unconfirmed: "Not widened: no public Lesson links to one of its Evidence sites, and that site's own box wasn't ticked. Nothing was written; ask again for a form that has it.",
} as const;

/**
 * audience_set's widening, answered without the box ticked (or declined), with
 * a form that didn't name a Source label no public Lesson shows any more
 * (D-450), or without the tick of an Evidence site no public Lesson links to
 * (D-451): the Lesson is unchanged.
 */
export function notWidenedAnswer(id: string, how: keyof typeof NOT_WIDENED_NOTES): ToolOutcome {
  return outcome(okAnswer({ id, changed: false, note: NOT_WIDENED_NOTES[how] }), how);
}
