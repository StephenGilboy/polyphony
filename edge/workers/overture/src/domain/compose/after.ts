// What a page read leaves to do once its page is built (OVT-0010, D-384):
// which answers become Copies, which Copies go, which keys are refreshed
// and which rest. Pure but for the Resting table it is given. It looks only
// at keys of the Page's own Panels, and only at what Cadence's plan kept,
// so a Panel the Viewer can't see leaves nothing behind.
import type { Copy, PanelKind, PanelResult } from "./page.ts";
import type { Holder, RestingKeys } from "./resting.ts";

/** How one Panel's read ended, for its Copy and its rest. */
export type ReadEnd = "good" | "no" | "late" | "failed" | "not_read";

/** Failures for lack of time or room, which a refresh with more of both may not have; any other would only fail again at once. */
const LATE: ReadonlySet<string | undefined> = new Set(["deadline", "over_ceiling", "page_too_large"]);

export function readEnd(result: PanelResult, kind: PanelKind): ReadEnd {
  switch (result.read.type) {
    case "answered":
      return kind.blocks(result.value) === null ? "failed" : "good";
    case "refused":
    case "opaque":
      return "no";
    case "failed":
      return LATE.has(result.code) ? "late" : "failed";
    case "not_read":
      return "not_read";
  }
}

export interface PageRead {
  /** What was read, or found not to need it, for what the plan kept: none without a plan. */
  readonly results: readonly PanelResult[];
  /** The Page's Panels that can have a Copy: each key with its kind. */
  readonly keys: ReadonlyMap<string, PanelKind>;
  /** The usable Copies this page had. */
  readonly copies: ReadonlyMap<string, Copy>;
  /** The keys this request took before it read. */
  readonly held: ReadonlySet<string>;
  readonly holder: Holder;
  /** Now, in milliseconds. */
  readonly now: number;
  readonly copyFreshSecs: number;
}

export interface AfterRead {
  readonly store: ReadonlyMap<string, unknown>;
  readonly remove: readonly string[];
  /** Keys this request now holds, to be read once more. */
  readonly refresh: readonly string[];
}

export function afterRead(page: PageRead, resting: RestingKeys): AfterRead {
  const { held, holder, now } = page;
  const [store, remove, refresh] = [new Map<string, unknown>(), [] as string[], [] as string[]];
  const results = resultsByKey(page.results, page.keys);
  // No plan, or a plan without this Panel, says nothing of the Motif.
  for (const key of held) if (!results.has(key)) resting.giveBack(key, holder, now);
  for (const [key, { result, kind }] of results) {
    const end = readEnd(result, kind);
    switch (end) {
      case "good":
        store.set(key, result.value);
        resting.end(key, holder, false, now);
        break;
      case "no":
        remove.push(key);
        resting.end(key, holder, false, now);
        break;
      case "late":
      case "failed":
        if (end === "late" && resting.take(key, holder, now)) refresh.push(key);
        else if (held.has(key)) resting.end(key, holder, true, now);
        else resting.rest(key, now);
        break;
      case "not_read": {
        const copy = page.copies.get(key);
        if (copy !== undefined && Math.floor(now / 1000) - copy.madeAt > page.copyFreshSecs && resting.take(key, holder, now)) refresh.push(key);
        break;
      }
    }
  }
  return { store, remove, refresh };
}

/** What a refresh leaves: its answer passes the same rules, and every key it held ends. */
export function afterRefresh(results: readonly PanelResult[], keys: ReadonlyMap<string, PanelKind>): { readonly store: ReadonlyMap<string, unknown>; readonly remove: readonly string[]; readonly failed: ReadonlySet<string> } {
  const [store, remove, failed] = [new Map<string, unknown>(), [] as string[], new Set(keys.keys())];
  for (const [key, { result, kind }] of resultsByKey(results, keys)) {
    const end = readEnd(result, kind);
    if (end === "good") store.set(key, result.value);
    else if (end === "no") remove.push(key);
    else continue;
    failed.delete(key);
  }
  return { store, remove, failed };
}

/** The kept Panels' results, once per key: Panels that share a key shared a read. */
function resultsByKey(results: readonly PanelResult[], keys: ReadonlyMap<string, PanelKind>): Map<string, { result: PanelResult; kind: PanelKind }> {
  const out = new Map<string, { result: PanelResult; kind: PanelKind }>();
  for (const result of results) {
    const kind = keys.get(result.key);
    if (kind !== undefined && !out.has(result.key)) out.set(result.key, { result, kind });
  }
  return out;
}
