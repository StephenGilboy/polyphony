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

/** A curation Tool a later PR of the chain builds (decline and withdraw in 2b, approve and audience_set in 3): unavailable, nothing read or written. */
export const NOT_BUILT: ToolOutcome = Object.freeze(outcome(UNAVAILABLE, "not_built"));

/** The core's Viewer answer for a curation caller: anything but every Audience ("all", the Owner) is refused. */
export function ownerOnly(audiences: "all" | readonly string[]): ToolOutcome | null {
  return audiences === "all" ? null : NOT_OWNER;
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

/** repertoire.import: the core's summary of each Proposal stored. */
export function importAnswer(summaries: readonly unknown[], records: number): ToolOutcome {
  return outcome(okAnswer({ imported: summaries }), null, { items: summaries.length, hits: records, appended: summaries.length, synced: 0 });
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

/** The duplicate ids kept at import, as JSON text the Worker wrote: a list of strings, else none (the row is not as written). */
export function storedDuplicates(text: string): string[] | undefined {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : undefined;
}

/** A stored row that isn't as the Worker wrote it: unavailable, never a partial answer. */
export const STORED_ROW: ToolOutcome = Object.freeze(outcome(UNAVAILABLE, "stored_row"));
