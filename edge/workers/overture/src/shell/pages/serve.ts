// Serves a composed page (OVT-0010): looks up its Panels' Copies, asks
// Cadence for the rest, composes what came back, and answers with the page's
// status and headers and one log line. Copies are stored, removed and
// refreshed after the response. The line holds fixed words only: never the Blocks, a key, an argument or a Motif's
// text, nor how many Panels Cadence left out.
import { afterRead } from "../../domain/compose/after.ts";
import type { PagesConfig } from "../../domain/compose/config.ts";
import { type Copy, type PageInput, type PanelKind, composePage } from "../../domain/compose/page.ts";
import { type Holder, RestingKeys } from "../../domain/compose/resting.ts";
import { composedHeaders } from "../../domain/headers.ts";
import type { Format } from "../../domain/negotiate.ts";
import { renderPage } from "../../domain/render-html.ts";
import { renderMarkdownPage } from "../../domain/render-markdown.ts";
import { type CopyStore, copyStore } from "./copies.ts";
import { copyKeys, outcomesUnder } from "./outcomes.ts";
import { askCadence } from "./read.ts";
import { refresh } from "./refresh.ts";

export type PageOutcome = "page_ok" | "page_degraded" | "page_paused" | "page_unavailable" | "page_copy_failed";
export const PAGE_OUTCOMES = ["page_ok", "page_degraded", "page_paused", "page_unavailable", "page_copy_failed"] as const satisfies readonly PageOutcome[];

export interface PageLine {
  readonly request_id: string;
  readonly reason: string | null;
  readonly status: number;
  readonly duration_ms: number;
}

export interface PageToServe {
  readonly input: Omit<PageInput, "answer" | "copies" | "outcomeOf" | "now">;
  /** The Page's Blocks, as Counterpoint's PageBlocks JSON. */
  readonly blocksText: string;
  readonly pages: PagesConfig;
  /** The deploy's environment and origin: where its Copies are kept. */
  readonly environment: string;
  readonly origin: string;
  readonly format: Format;
  readonly hsts: boolean;
  /** When the request arrived, in milliseconds. */
  readonly startedMs: number;
}

/** A log reason holds at most 128 characters, so a page names its first few. */
const MAX_REASONS = 3;

/** What a page takes from outside: the request's waitUntil, and in tests the clock (milliseconds) and the Resting table. */
export interface PageDeps {
  readonly waitUntil?: ((p: Promise<unknown>) => void) | undefined;
  readonly now?: () => number;
  readonly resting?: RestingKeys;
}

/** This isolate's Resting table: made once, since a deploy's times don't change. */
let isolateResting: RestingKeys | undefined;

/** The page as a Response's parts, or null when nothing of it is the Viewer's to see. */
export async function servePage(publicChat: unknown, page: PageToServe, log: (outcome: PageOutcome, line: PageLine) => void, deps: PageDeps = {}): Promise<{ status: number; body: string; headers: Record<string, string> } | null> {
  const { input, pages, format, hsts, startedMs } = page;
  const clock = deps.now ?? Date.now;
  const resting = deps.resting ?? (isolateResting ??= new RestingKeys(pages));
  const holder: Holder = Symbol("page");
  const requestId = crypto.randomUUID();
  const left = () => Math.max(0, startedMs + pages.pageDeadlineMs - clock());

  const store = copyStore(page.environment, page.origin, pages.copyStaleSecs);
  const keys = panelKeys(page);
  // Half of what the page has beyond Cadence's own deadline, so a slow lookup can't cost the read its time.
  const found = keys.size === 0 ? new Map<string, Copy>() : await store.find(keys.keys(), Math.min(left(), (pages.pageDeadlineMs - pages.readDeadlineMs) / 2));
  const now = Math.floor(clock() / 1000);
  const copies = usable(found, keys, pages.copyStaleSecs, now);

  const held = new Set<string>();
  const unread = [...keys.keys()].filter((key) => {
    if (copies.has(key) || resting.rests(key, clock())) return true;
    // Its rest is over: this request tries again, and the others see it resting.
    if (resting.due(key, clock()) && resting.take(key, holder, clock())) held.add(key);
    return false;
  });
  const { answer, reason } = await askCadence(publicChat, { place: input.place, blocksText: page.blocksText, readDeadlineMs: pages.readDeadlineMs, waitMs: left(), copyKeys: unread, requestId });
  const after = afterRead({ answer, keys, copies, held, holder, now: clock(), copyFreshSecs: pages.copyFreshSecs }, resting);

  const composed = composePage({ ...input, answer, copies, outcomeOf: outcomesUnder(pages), now });
  const status = composed.page === "not_found" ? 404 : composed.status;
  const line = (why: string | null): PageLine => ({ request_id: requestId, reason: why, status, duration_ms: clock() - startedMs });
  const change = changeCopies(store, clock, (what) => log("page_copy_failed", line(what)));
  const work: Promise<void>[] = [];
  if (after.store.size > 0 || after.remove.length > 0) work.push(change(after.store, after.remove));
  if (after.refresh.length > 0) work.push(refresh(publicChat, { answer, keys: only(keys, after.refresh), holder, deadlineMs: pages.refreshDeadlineMs, requestId, now: clock }, resting, change));
  if (work.length > 0) deps.waitUntil?.(Promise.all(work));

  if (composed.page === "not_found") return null;
  const body = format === "markdown" ? renderMarkdownPage(composed.view) : renderPage(composed.view);
  const outcome = composed.page === "paused" ? "page_paused" : composed.status === 503 ? "page_unavailable" : composed.degraded ? "page_degraded" : "page_ok";
  const reasons = reason === null ? composed.reasons.slice(0, MAX_REASONS) : [reason];
  log(outcome, line(reasons.length === 0 ? null : reasons.join(":")));
  return { status: composed.status, body, headers: composedHeaders(format, hsts, composed, pages.retrySecs) };
}

/** The Page's Panels that can have a Copy, each key with its kind as Overture shows it. */
function panelKeys({ blocksText, input }: PageToServe): Map<string, PanelKind> {
  return new Map(
    [...copyKeys(blocksText, input.tier)].flatMap(([key, name]) => {
      const kind = input.kinds.get(name);
      return kind === undefined ? [] : [[key, kind] as const];
    }),
  );
}

const only = (keys: ReadonlyMap<string, PanelKind>, some: readonly string[]) => new Map([...keys].filter(([key]) => some.includes(key)));

/** The Copies that could show: any other is no Copy, so its Panel is read. */
function usable(found: ReadonlyMap<string, Copy>, keys: ReadonlyMap<string, PanelKind>, staleSecs: number, now: number): Map<string, Copy> {
  return new Map([...found].filter(([key, { madeAt, value }]) => madeAt <= now && now - madeAt <= staleSecs && (keys.get(key)?.blocks(value) ?? null) !== null));
}

/** Stores and removes Copies, telling the log which of the two failed: never why, or for which key. */
const changeCopies = (store: CopyStore, clock: () => number, failed: (what: "store" | "remove") => void) => async (put: ReadonlyMap<string, unknown>, remove: readonly string[]): Promise<void> => {
  const madeAt = Math.floor(clock() / 1000);
  await Promise.all([
    ...[...put].map(([key, value]) => store.put(key, { madeAt, value }).catch(() => failed("store"))),
    ...remove.map((key) => store.remove(key).catch(() => failed("remove"))),
  ]);
};
