// Serves a Page of Fugue's (OVT-0011, D-383, D-402): `/` from the one in the
// home Slot, `/pages/<slug>` by its slug. Two reads: the Page itself, then
// its Panels, all over by the reads' deadline. With a Copy of the Page in
// hand its Panels are asked for beside the Page, so that a Fugue that hangs
// still leaves them their time; without one, Cadence is given no more for
// the Page than leaves its Panels half of it.
// The home Page has one more Copy, in KV, for a data centre that has none
// of its own (home-copy.ts).
//
// Until the site config loses the Owner's own words, `/` shows them whenever
// it can't show the Page's.
import { type ReadEnd, afterRead, readEnd } from "../../domain/compose/after.ts";
import { type PageText, readPageText } from "../../domain/compose/own.ts";
import { type ComposedPage, type Copy, type PageAnswer, composePage } from "../../domain/compose/page.ts";
import type { Holder } from "../../domain/compose/resting.ts";
import { type PageFrame, type PageName, type SourceAnswer, type Words, framed, fuguesAnswer, pageKind, withPanelRead, wordless, wordsOf } from "../../domain/compose/source.ts";
import type { LinkPlace } from "../../domain/chat/places.ts";
import { PAGES_PREFIX } from "../../domain/routes.ts";
import { type HomeCopy, homeCopy } from "./home-copy.ts";
import { outcomesUnder, sourceKey } from "./outcomes.ts";
import { type PanelAsk, askPanels, retry, settle, spared, usable } from "./panels.ts";
import { askSource } from "./read.ts";
import { type Asked, type PageDeps, type PageLog, type PageVisit, type ServedPage, type Visit, openVisit } from "./visit.ts";

const SOURCE = "fugue.page";

export interface FuguePage extends Asked {
  readonly name: PageName;
  /** The home page from the site config; a /pages/ page takes only its frame. */
  readonly home: PageFrame;
  readonly places: readonly LinkPlace[];
  /** The KV binding with the home Page's Copy. */
  readonly homeCopy?: unknown;
}

/** The page as a Response's parts, or null when there is no such Page for the Viewer. */
export async function serveFuguePage(publicChat: unknown, page: FuguePage, log: PageLog, deps: PageDeps = {}): Promise<ServedPage | null> {
  const place = "slot" in page.name ? "home" : "path";
  const visit = openVisit(publicChat, place, page, log, deps);
  const frame: PageFrame = { ...page.home, place, path: "slug" in page.name ? `${PAGES_PREFIX}${page.name.slug}` : "/" };
  const outcomeOf = outcomesUnder(page.pages);
  const seconds = () => Math.floor(visit.now() / 1000);
  const compose = (input: PageFrame, answer: PageAnswer, copies: ReadonlyMap<string, Copy> = new Map()) => composePage({ ...input, answer, copies, outcomeOf, now: seconds() });
  const ask = (text: PageText) => askPanels(visit, frame, JSON.stringify({ place, blocks: text.blocks }));

  const source = await openSource(visit, page, ask);
  const { answer, copy, early } = await source.asked;
  source.keep(answer);
  const said = wordsOf({ answer, copy, places: page.places, outcomeOf, now: seconds() });
  if (said.type !== "page") {
    early?.drop();
    return without(visit, frame, said, compose);
  }

  const asked = panelsOf(said.text, place, early, ask);
  const panels = await asked.done;
  panels.keep();
  const { words, read } = withPanelRead(said, panels.read, asked.readMs < page.pages.readDeadlineMs / 2);
  if (words.type !== "page") return without(visit, frame, words, compose);
  const composed = compose(framed(frame, words, seconds()), read.answer, panels.copies);
  if (composed.page === "not_found") return without(visit, frame, { type: "no_page" }, compose);
  if (!composed.bare) return visit.serve(composed, read.reason, place === "home" ? "page" : undefined);
  // Nothing of it shows. If its plan is known, that is the same as no such Page (D-382).
  if (read.answer.type === "planned") return without(visit, frame, { type: "no_page" }, compose);
  return without(visit, frame, { type: "unplanned", reason: read.reason }, compose);
}

/** The read for the Page that shows: the early one if it was made for the same Blocks, or a new one in the time that is left. */
function panelsOf(text: PageText, place: "home" | "path", early: PanelAsk | null, ask: (text: PageText) => PanelAsk): PanelAsk {
  if (early?.blocksText === JSON.stringify({ place, blocks: text.blocks })) return early;
  early?.drop();
  return ask(text);
}

type PageCopy = Copy & { readonly text: PageText };

/** The Copy in hand, with its Panels, asked for as soon as it was. */
interface InHand {
  readonly copy: PageCopy | null;
  readonly early: PanelAsk | null;
}

interface Source {
  readonly asked: Promise<InHand & { readonly answer: SourceAnswer }>;
  /** The answer's Copy is stored, removed or tried once more after the response. */
  readonly keep: (answer: SourceAnswer) => void;
}

/** Looks up the Page's Copy, then asks for the Page, and for its Panels with `ask` once a Copy is in hand. Only a fresh Copy, or a key that rests, spares Fugue the read; Lockdown and Fugue's state are asked for every time. */
async function openSource(visit: Visit, { name, places, homeCopy: binding }: FuguePage, ask: (text: PageText) => PanelAsk): Promise<Source> {
  const { pages, resting, now } = visit;
  const [argsText, key, holder] = [JSON.stringify(name), sourceKey(SOURCE, name), Symbol("source") as Holder];
  const keys = new Map(key === null ? [] : [[key, pageKind(places)]]);
  const usableCopy = (found: ReadonlyMap<string, Copy>): PageCopy | null => {
    const [kept] = usable(found, keys, pages.copyStaleSecs, Math.floor(now() / 1000)).values();
    const text = kept === undefined ? null : readPageText(kept.value, places);
    return kept === undefined || text === null ? null : { ...kept, text };
  };
  const inHand = (copy: PageCopy | null): InHand => ({ copy, early: copy === null ? null : ask(copy.text) });
  const cached = usableCopy(await visit.find(keys.keys()));

  const unread = key !== null && spared(visit, key, cached ?? undefined);
  const held = new Set([...keys.keys()].filter((k) => !unread && retry(visit, k, holder)));
  const read = { kind: SOURCE, argsText, requestId: visit.requestId };
  // Overture waits past Cadence's deadline, up to the end of the reads: a Fugue that hangs is then Cadence's word, not silence, and its Copy may show.
  const deadlineMs = Math.max(1, Math.floor(Math.min(pages.sourceDeadlineMs, visit.readLeft() - pages.readDeadlineMs / 2)));
  const askedMs = now();
  const answered = askSource(visit.publicChat, { ...read, deadlineMs, waitMs: visit.readLeft(), copyKeys: unread ? [key] : [] });
  const results = (answer: SourceAnswer) => {
    const own = key === null ? null : fuguesAnswer(answer, key);
    return own === null ? [] : [own];
  };
  const kv = key === null || !("slot" in name) ? null : homeCopy(binding, pages.copyStaleSecs);
  const asked = (async () => {
    let hand = inHand(cached);
    let over = false;
    const looked =
      cached !== null || kv === null || key === null
        ? null
        : kv.find().then((found) => {
            if (!over && found !== null) hand = inHand(usableCopy(new Map([[key, found]])));
          });
    const answer = await answered;
    // A read that failed at once would beat KV to it, so it waits for the Copy, but never into the Panels' half of the time.
    if (looked !== null && hand.copy === null && results(answer).some((r) => FAILED.has(readEnd(r, pageKind(places))))) await within(looked, visit.readLeft() - pages.readDeadlineMs / 2);
    over = true;
    return { ...hand, answer };
  })();

  const changes = kv === null || key === null ? visit : alsoIn(kv, visit, key);
  const keep = (answer: SourceAnswer) => {
    const after = afterRead({ results: results(answer), keys, held, holder, now: now() }, resting);
    settle(changes, after, keys, holder, askedMs, async (_, times) => results(await askSource(visit.publicChat, { ...read, ...times, copyKeys: [] })));
  };
  return { asked, keep };
}

/** The ends of a read for which a Copy can show. */
const FAILED: ReadonlySet<ReadEnd> = new Set(["late", "failed", "not_read"]);

async function within(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, Math.max(0, ms))))]);
  clearTimeout(timer);
}

/** The visit, whose changes to the Page's Copy go to KV as well. */
const alsoIn = (kv: HomeCopy, visit: Visit, key: string): Visit => ({
  ...visit,
  async change(put, remove, askedMs) {
    const home = async () => {
      if (put.has(key)) await kv.put({ madeAt: Math.floor(askedMs / 1000), value: put.get(key) }, Math.floor(visit.now() / 1000)).catch(() => visit.copyFailed("home_store"));
      if (remove.includes(key)) await kv.remove().catch(() => visit.copyFailed("home_remove"));
    };
    await Promise.all([visit.change(put, remove, askedMs), home()]);
  },
});

type NoWords = Exclude<Words, { type: "page" }> | { readonly type: "unplanned"; readonly reason: string | null };

/** What goes out with none of the Page's words: on `/` the config's own home page, elsewhere a 404 or a 503. */
async function without(visit: PageVisit, frame: PageFrame, words: NoWords, compose: (input: PageFrame, answer: PageAnswer) => ComposedPage): Promise<ServedPage | null> {
  const home = frame.place === "home";
  if (!home && (words.type === "no_page" || words.type === "not_offered")) return null;
  const answer = (): PageAnswer => {
    if (words.type === "paused" || words.type === "unknown" || words.type === "unplanned") return { type: words.type };
    return { type: home ? "not_asked" : "unknown" };
  };
  const composed = compose(home ? frame : wordless(frame), answer());
  if (composed.page === "not_found") return null;
  const reason = "reason" in words ? words.reason : words.type === "not_offered" ? "not_offered" : null;
  // The config's words are all there, but they aren't what the Page would say: never kept, so the Page is back as soon as it can be.
  return visit.serve(home && reason !== null ? { ...composed, degraded: true } : composed, reason, home ? "config" : undefined);
}
