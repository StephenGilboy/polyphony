// The reading Tools' flows (REP-0003): what each reads, in what order, and
// which package call judges it. No rule lives here: every decision is
// repertoire-core's (through @polyphony/repertoire), and every answer is
// mapped by domain/tools.ts.
//
// The caller is built only from the verified claims' Subject and the
// Worker's own OWNER_SUBJECT_ID, with no Groups until REP-0011; the Viewer
// it gives is worked out in Rust, never here (plan drift 4, FU-789).
import { type CallerWire, framedLessons, framedLookup, indexRow, searchScope, searchWords, themes } from "@polyphony/repertoire";
import type { CallInput } from "../domain/input.ts";
import type { Served } from "../domain/config.ts";
import { type ToolOutcome, failure, readAnswer, searchAnswer, themesAnswer } from "../domain/tools.ts";
import { type Audiences, type LogWho, READ_INCOMING_CAP, type RepertoireStore, SEARCH_INCOMING_CAP } from "./storage.ts";

/**
 * What every Tool gets: the time read once, the environment, the Library
 * config text, the caller, who the verified claims name (Subject, Grant,
 * request id: for the curation log and the client label), the store, and
 * the call's elicitation input.
 */
export type ToolContext = {
  readonly now: number;
  readonly environment: Served;
  readonly config: string;
  readonly caller: CallerWire;
  readonly who: LogWho;
  readonly store: RepertoireStore;
  /** The call's `_meta`, requestState and inputResponses as Cadence passed them (CTR-0010), or nulls. */
  readonly input: CallInput;
};

/** The server's day, `YYYY-MM-DD`, from the time read once for the call. */
export function dayOf(now: number): string {
  return new Date(now * 1000).toISOString().slice(0, 10);
}

/**
 * repertoire.themes: the Themes on the published Lessons the core's
 * search_scope lets the caller see, then the config's (D-401). A Theme only
 * a hidden Lesson has is never read, so the answer is the one without it.
 */
export async function themesTool(ctx: ToolContext): Promise<ToolOutcome> {
  const scope = searchScope(ctx.caller);
  if (!scope.ok) return failure(scope.error);
  return themesAnswer(themes(ctx.config, await ctx.store.usedThemes(scope.value.audiences), ctx.environment));
}

/**
 * repertoire.read: the Lesson's Record and the Lessons linked to or from it,
 * each load filtered by the Audiences the core's search_scope names (so a
 * hidden Lesson is never read and never takes a slot under a cap), then the
 * core's framed lookup. A hidden id loads nothing and answers exactly as a
 * missing one.
 */
export async function readTool(ctx: ToolContext, id: string): Promise<ToolOutcome> {
  const scope = searchScope(ctx.caller);
  if (!scope.ok) return failure(scope.error);
  const audiences: Audiences = scope.value.audiences;
  const records: string[] = [];
  const own = await ctx.store.record(id, audiences);
  if (own !== undefined) {
    const row = indexRow(own, ctx.environment);
    if (!row.ok) return failure(row.error);
    records.push(own);
    // Outgoing: the Lessons it supersedes (at most the core's cap of 5).
    records.push(...(await ctx.store.records(row.value.supersedes, audiences)));
    // Incoming: the Lessons that supersede it, lowest from_id first, capped.
    records.push(...(await ctx.store.linkers(id, audiences, READ_INCOMING_CAP)));
  }
  const unique = [...new Set(records)];
  return readAnswer(framedLookup(ctx.config, ctx.caller, id, unique, dayOf(ctx.now), ctx.environment), unique.length);
}

/**
 * repertoire.search: the core's MATCH strings for the words (refused words
 * are invalid_arguments), then one page of hits from the table and Audiences the core's
 * search_scope names, filtered before LIMIT: Lessons with every word or, when
 * the caller can see none, the closest (FU-894). Both searches take the same
 * filters, so a hidden Lesson neither appears nor decides which one answers.
 * For each hit, the Lessons it
 * supersedes and the two lowest-id Lessons that supersede it, each load
 * Audience-filtered; then the core's framed page. No hit: the framing and
 * licence lines alone, for a Theme no visible Lesson has too, so a filter
 * never tells a hidden Lesson's Theme from an unused one (D-352).
 */
export async function searchTool(ctx: ToolContext, words: string, themeFilter: readonly string[] | null): Promise<ToolOutcome> {
  const search = searchWords(words);
  if (!search.ok) return failure(search.error);
  const { match, close } = search.value;
  const scope = searchScope(ctx.caller);
  if (!scope.ok) return failure(scope.error);
  const audiences: Audiences = scope.value.audiences;
  const page = (m: string) => ctx.store.search(scope.value.table, m, audiences, themeFilter);
  const every = await page(match);
  const hits = every.length === 0 && typeof close === "string" ? await page(close) : every;
  const records: string[] = [];
  const outgoing: string[] = [];
  for (const hit of hits) {
    const row = indexRow(hit.record, ctx.environment);
    if (!row.ok) return failure(row.error);
    records.push(hit.record);
    outgoing.push(...row.value.supersedes);
  }
  records.push(...(await ctx.store.records(outgoing, audiences)));
  for (const hit of hits) records.push(...(await ctx.store.linkers(hit.id, audiences, SEARCH_INCOMING_CAP)));
  const unique = [...new Set(records)];
  const ids = hits.map((h) => h.id);
  return searchAnswer(framedLessons(ctx.config, ctx.caller, ids, unique, dayOf(ctx.now), ctx.environment), unique.length);
}
