// Refreshes Copies after the response (OVT-0010, D-384): one read, with more
// time than a page has, for the keys this request holds. It runs in
// waitUntil. However it ends, the keys it holds end too; only a good answer
// changes a Copy, and only a clear no removes one.
import type { PageBlock } from "@polyphony/counterpoint";
import { afterRefresh } from "../../domain/compose/after.ts";
import type { PageAnswer, PanelKind, PanelResult } from "../../domain/compose/page.ts";
import type { Holder } from "../../domain/compose/resting.ts";
import type { ReadTimes } from "./read.ts";
import type { Visit } from "./visit.ts";

/** Cadence is given the refresh deadline and answers just after it, with the Panels that made it. */
const ANSWER_GRACE_MS = 1_000;

export async function refresh(visit: Visit, keys: ReadonlyMap<string, PanelKind>, holder: Holder, read: (times: ReadTimes) => Promise<readonly PanelResult[]>): Promise<void> {
  const deadlineMs = visit.pages.refreshDeadlineMs;
  const askedMs = visit.now();
  const { store, remove, failed } = afterRefresh(await read({ deadlineMs, waitMs: deadlineMs + ANSWER_GRACE_MS }), keys);
  // The Copy first: a request that comes between finds the key resting, not a second read to make.
  await visit.change(store, remove, askedMs);
  for (const key of keys.keys()) visit.resting.end(key, holder, failed.has(key), visit.now());
}

/** The plan's own Panels for `keys`, once each: kinds and arguments Counterpoint has checked. */
export function blocksOf(answer: PageAnswer, keys: ReadonlyMap<string, PanelKind>): PageBlock[] {
  if (answer.type !== "planned" || answer.plan.type !== "page") return [];
  const wanted = new Map(answer.panels.filter((p) => keys.has(p.key)).map((p) => [p.key, p.section]));
  const sections = new Set(wanted.values());
  return answer.plan.items.flatMap((i): PageBlock[] => (i.type === "panel" && sections.has(i.section) ? [{ type: "panel", kind: i.kind, args: i.args }] : []));
}
