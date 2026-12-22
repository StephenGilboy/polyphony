// What the Owner's curation Tools answer (REP-0005), from what
// @polyphony/repertoire gave. Pure, and imports no WASM package. Every
// decision about a Proposal (both nets, the flag, the framing, the
// summary's fields) is repertoire-core's; these builders only map its
// answers, and the store's, to a Contract ToolResult with fixed words.
import type { ToolResult } from "@polyphony/counterpoint";
import { REFUSAL } from "./call.ts";
import { type CoreResult, type ToolOutcome, UNAVAILABLE, failure, okAnswer, outcome, reasonOf } from "./tools.ts";

/** How many open Proposals one repertoire.proposals page lists. */
export const PROPOSALS_PAGE = 20;

/** The one answer for a reference that is unknown, declined or approved (plan, finding 7). */
export const NOT_OPEN: ToolResult = Object.freeze({ kind: "err", code: "not_found", message: "no open Proposal with that reference" });

/** repertoire.proposals with nothing open: exactly these bytes. */
export const NOTHING_TO_REVIEW = Object.freeze({ open: [], note: "Nothing to review." });

/**
 * A caller whose Viewer the core says is not the Owner: the same fixed
 * refusal as a missing Scope, so the Tool says nothing about who the Owner
 * is; `not_owner` in the log only.
 */
export const NOT_OWNER: ToolOutcome = Object.freeze(outcome(REFUSAL, "not_owner"));

/** The core's Viewer answer for a curation caller: anything but every Audience ("all", the Owner) is refused. */
export function ownerOnly(audiences: "all" | readonly string[]): ToolOutcome | null {
  return audiences === "all" ? null : NOT_OWNER;
}

/** A Lesson id with no Lesson behind it (the caller is the Owner, who sees every Audience). */
export const NO_LESSON: ToolResult = Object.freeze({ kind: "err", code: "not_found", message: "no Lesson with that id" });

/** withdraw or audience_set on a tombstone (the core's AlreadyWithdrawn, D-344): nothing written. */
export const ALREADY_WITHDRAWN: ToolOutcome = Object.freeze(
  outcome({ kind: "err", code: "invalid_arguments", message: "That Lesson is already withdrawn." }, "already_withdrawn"),
);

/** A guarded write on a Lesson whose row changed after it was read: the batch rolled back, nothing written or logged. */
export const LESSON_CHANGED: ToolOutcome = Object.freeze(
  outcome({ kind: "err", code: "unavailable", message: "The Lesson changed while this ran. Nothing was written; try again." }, "changed"),
);

/** The arguments a curation write's core call may refuse by their word alone: the Owner's own choice, so invalid_arguments. */
const CHOICE_ARGUMENTS: ReadonlySet<string> = new Set(["reason", "audience"]);

/**
 * A binding error from decline, withdraw or audience_change: a tombstone is
 * ALREADY_WITHDRAWN, a reason or Audience word the core refuses is
 * invalid_arguments naming only the argument, anything else as every
 * binding error is mapped.
 */
export function curationFailure(error: { readonly type: string; readonly detail?: unknown }): ToolOutcome {
  if (error.type === "AlreadyWithdrawn") return ALREADY_WITHDRAWN;
  const argument = (error.detail as { argument?: unknown } | undefined)?.argument;
  if (typeof argument === "string" && CHOICE_ARGUMENTS.has(argument)) {
    return outcome({ kind: "err", code: "invalid_arguments", message: `${argument}: not one the Tool takes` }, reasonOf(error));
  }
  return failure(error);
}

/** repertoire.decline: the core's Declined answer, as stored and logged. */
export function declinedAnswer(reference: string, reason: string): ToolOutcome {
  return outcome(okAnswer({ declined: reference, reason }), null, { items: 1, hits: 0, appended: 1, synced: 0 });
}

/** repertoire.withdraw: the Lesson's id, now a tombstone. */
export function withdrawnAnswer(id: string): ToolOutcome {
  return outcome(okAnswer({ withdrawn: id }), null, { items: 1, hits: 1, appended: 1, synced: 0 });
}

/** repertoire.audience_set: the Lesson, the Audience it now has, and whether that changed anything. */
export function audienceAnswer(id: string, audience: string, changed: boolean): ToolOutcome {
  return outcome(okAnswer({ id, audience, changed }), null, { items: 1, hits: 1, appended: changed ? 1 : 0, synced: 0 });
}

/** An import larger than the config's max_import_batch (D-345): refused whole, nothing read. */
export function batchTooLarge(max: number): ToolOutcome {
  return outcome({ kind: "err", code: "invalid_arguments", message: `An import takes at most ${max} Proposals. Nothing was stored.` }, "max_import_batch");
}

/** An import whose guard found it would pass max_open_proposals (D-345): nothing stored. */
export function tooManyOpen(max: number): ToolOutcome {
  return outcome(
    { kind: "err", code: "invalid_arguments", message: `Importing these would pass the most open Proposals, ${max}. Decline or approve some first. Nothing was stored.` },
    "max_open_proposals",
  );
}

/**
 * Proposal `index` (from 0) the core refused at import: invalid_arguments
 * naming it (from 1) and each problem by path and rule only. The core's
 * problems carry no sample, so nothing the Proposal said comes back. Any
 * other failure is mapped as every binding error is.
 */
export function importRefused(index: number, error: { readonly type: string; readonly detail?: unknown }): ToolOutcome {
  if (error.type !== "Refused") return failure(error);
  const problems = (error.detail as { problems?: unknown }).problems;
  const lines = Array.isArray(problems)
    ? problems.flatMap((p: unknown) => {
        const { path, rule } = (p ?? {}) as { path?: unknown; rule?: unknown };
        return typeof path === "string" && typeof rule === "string" ? [`${path}: ${rule}`] : [];
      })
    : [];
  const message = [`Proposal ${index + 1} was not accepted. Nothing was stored.`, ...lines].join("\n");
  return outcome({ kind: "err", code: "invalid_arguments", message }, `import:${reasonOf(error)}`);
}

/**
 * The approval form's refusal of one Proposal at import: the form was made
 * for that Proposal alone, so its `$[0]` path is the whole Proposal, `$`.
 */
export function importFormRefused(index: number, error: { readonly type: string; readonly detail?: unknown }): ToolOutcome {
  if (error.type !== "Refused") return failure(error);
  const detail = error.detail as { problems?: unknown };
  const problems = Array.isArray(detail.problems) ? detail.problems.map((p: unknown) => ({ ...(p as object), path: "$" })) : detail.problems;
  return importRefused(index, { ...error, detail: { ...detail, problems } });
}

/** A Proposal of an import that was already open: its place in the call (from 1) and the reference it is open under. */
export type AlreadyOpen = { readonly proposal: number; readonly reference: string };

/**
 * repertoire.import: the core's summary of each Proposal stored, and, when
 * there are any, the ones already open, which were not stored again
 * (FU-881). A repeated import answers an empty `imported`.
 */
export function importAnswer(summaries: readonly unknown[], open: readonly AlreadyOpen[], records: number): ToolOutcome {
  const answer = open.length === 0 ? { imported: summaries } : { imported: summaries, already_open: open };
  return outcome(okAnswer(answer), null, { items: summaries.length + open.length, hits: records, appended: summaries.length, synced: 0 });
}

/** repertoire.proposals: a page of the core's summaries, and where the next page starts after (when there is one). */
export function proposalsAnswer(summaries: readonly unknown[], next: string | null, records: number): ToolOutcome {
  if (summaries.length === 0) return outcome(okAnswer(NOTHING_TO_REVIEW), null);
  const page = next === null ? { open: summaries } : { open: summaries, next };
  return outcome(okAnswer(page), null, { items: summaries.length, hits: records, appended: 0, synced: 0 });
}

/** repertoire.proposal: the core's framed Proposal. */
export function proposalAnswer(r: CoreResult, records: number): ToolOutcome {
  if (!r.ok) return failure(r.error);
  return outcome(okAnswer(r.value), null, { items: 1, hits: records, appended: 0, synced: 0 });
}

/** The most Lessons a Proposal is compared with (the core's MAX_LIKELY_DUPLICATES). */
export const MAX_DUPLICATES = 3;

/** The ids of the closest Lessons found at import, as JSON text the Worker wrote: a list of at most three strings, else none (the row is not as written). */
export function storedDuplicates(text: string): string[] | undefined {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  return Array.isArray(v) && v.length <= MAX_DUPLICATES && v.every((x) => typeof x === "string") ? v : undefined;
}

/** A stored row that isn't as the Worker wrote it: unavailable, never a partial answer. */
export const STORED_ROW: ToolOutcome = Object.freeze(outcome(UNAVAILABLE, "stored_row"));
