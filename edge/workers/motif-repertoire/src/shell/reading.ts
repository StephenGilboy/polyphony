// The reading Tools' flows (REP-0003): what each reads, in what order, and
// which package call judges it. No rule lives here: every decision is
// repertoire-core's (through @polyphony/repertoire), and every answer is
// mapped by domain/tools.ts.
//
// The caller is built only from the verified claims' Subject and the
// Worker's own OWNER_SUBJECT_ID, with no Groups until REP-0011; the Viewer
// it gives is worked out in Rust, never here (plan drift 4, FU-789).
import { type CallerWire, framedLookup, indexRow, searchScope, themes } from "@polyphony/repertoire";
import type { Served } from "../domain/config.ts";
import { type ToolOutcome, failure, readAnswer, themesAnswer } from "../domain/tools.ts";
import { type Audiences, READ_INCOMING_CAP, type RepertoireStore } from "./storage.ts";

/** What every Tool gets: the time read once, the environment, the Library config text, the caller and the store. */
export type ToolContext = {
  readonly now: number;
  readonly environment: Served;
  readonly config: string;
  readonly caller: CallerWire;
  readonly store: RepertoireStore;
};

/** The server's day, `YYYY-MM-DD`, from the time read once for the call. */
export function dayOf(now: number): string {
  return new Date(now * 1000).toISOString().slice(0, 10);
}

/** repertoire.themes: the config's vocabulary. Reads no storage. */
export function themesTool(ctx: ToolContext): ToolOutcome {
  return themesAnswer(themes(ctx.config, ctx.environment));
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
