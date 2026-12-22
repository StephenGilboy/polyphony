// Refreshes Copies after the response (OVT-0010, D-384): one page read, with
// more time than a page has, for the Panels whose keys this request holds.
// It runs in waitUntil. However it ends, the keys it holds end too; only a
// good answer changes a Copy, and only a clear no removes one.
import type { PageBlock, PageBlocks } from "@polyphony/counterpoint";
import { afterRefresh } from "../../domain/compose/after.ts";
import type { PageAnswer, PanelKind } from "../../domain/compose/page.ts";
import type { Holder, RestingKeys } from "../../domain/compose/resting.ts";
import { askCadence } from "./read.ts";

/** Cadence is given the refresh deadline and answers just after it, with the Panels that made it. */
const ANSWER_GRACE_MS = 1_000;

export interface Refresh {
  /** The answer whose plan kept these Panels. */
  readonly answer: PageAnswer;
  /** The keys to refresh, held by `holder`, each with its kind. */
  readonly keys: ReadonlyMap<string, PanelKind>;
  readonly holder: Holder;
  readonly deadlineMs: number;
  readonly requestId: string;
  readonly now: () => number;
}

export async function refresh(publicChat: unknown, r: Refresh, resting: RestingKeys, change: (store: ReadonlyMap<string, unknown>, remove: readonly string[]) => Promise<void>): Promise<void> {
  const blocksText = JSON.stringify({ place: "path", blocks: blocksOf(r.answer, r.keys) } satisfies PageBlocks);
  const { answer } = await askCadence(publicChat, { place: "path", blocksText, readDeadlineMs: r.deadlineMs, waitMs: r.deadlineMs + ANSWER_GRACE_MS, copyKeys: [], requestId: r.requestId });
  const { store, remove, failed } = afterRefresh(answer, r.keys);
  // The Copy first: a request that comes between finds the key resting, not a second read to make.
  await change(store, remove);
  for (const key of r.keys.keys()) resting.end(key, r.holder, failed.has(key), r.now());
}

/** The plan's own Panels for `keys`, once each: kinds and arguments Counterpoint has checked. */
function blocksOf(answer: PageAnswer, keys: ReadonlyMap<string, PanelKind>): PageBlock[] {
  if (answer.type !== "planned" || answer.plan.type !== "page") return [];
  const wanted = new Map(answer.panels.filter((p) => keys.has(p.key)).map((p) => [p.key, p.section]));
  const sections = new Set(wanted.values());
  return answer.plan.items.flatMap((i): PageBlock[] => (i.type === "panel" && sections.has(i.section) ? [{ type: "panel", kind: i.kind, args: i.args }] : []));
}
