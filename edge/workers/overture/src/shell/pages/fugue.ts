// Serves a Page of Fugue's (OVT-0011, D-383, D-402): `/` from the one in the
// home Slot, `/pages/<slug>` by its slug. Two reads: the Page itself, then
// its Panels, all over by the reads' deadline. With a Copy of the Page in
// hand its Panels are asked for beside the Page, so that a Fugue that hangs
// still leaves them their time; without one, Cadence is given no more for
// the Page than leaves its Panels half of it.
//
// Until the site config loses the Owner's own words, `/` shows them whenever
// it can't show the Page's.
import { afterRead } from "../../domain/compose/after.ts";
import { type PageText, readPageText } from "../../domain/compose/own.ts";
import { type ComposedPage, type Copy, type PageAnswer, composePage } from "../../domain/compose/page.ts";
import type { Holder } from "../../domain/compose/resting.ts";
import { type PageFrame, type PageName, type SourceAnswer, type Words, framed, fuguesAnswer, pageKind, withPanelRead, wordless, wordsOf } from "../../domain/compose/source.ts";
import type { LinkPlace } from "../../domain/chat/places.ts";
import { outcomesUnder, sourceKey } from "./outcomes.ts";
import { type PanelAsk, type PanelRead, askPanels, retry, settle, usable } from "./panels.ts";
import { askSource } from "./read.ts";
import { type Asked, type PageDeps, type PageLog, type ServedPage, type Visit, openVisit } from "./visit.ts";

const SOURCE = "fugue.page";

export interface FuguePage extends Asked {
  readonly name: PageName;
  /** The home page from the site config; a /pages/ page takes only its frame. */
  readonly home: PageFrame;
  readonly places: readonly LinkPlace[];
}

/** The page as a Response's parts, or null when there is no such Page for the Viewer. */
export async function serveFuguePage(publicChat: unknown, page: FuguePage, log: PageLog, deps: PageDeps = {}): Promise<ServedPage | null> {
  const visit = openVisit(publicChat, page, log, deps);
  const place = "slot" in page.name ? "home" : "path";
  const frame: PageFrame = { ...page.home, place };
  const outcomeOf = outcomesUnder(page.pages);
  const seconds = () => Math.floor(visit.now() / 1000);
  const compose = (input: PageFrame, answer: PageAnswer, copies: ReadonlyMap<string, Copy> = new Map()) => composePage({ ...input, answer, copies, outcomeOf, now: seconds() });
  const ask = (text: PageText) => askPanels(visit, frame, JSON.stringify({ place, blocks: text.blocks }));

  const source = await openSource(visit, page);
  const early = source.copy === null ? null : ask(source.copy.text);
  const answer = await source.asked;
  source.keep(answer);
  const said = wordsOf({ answer, copy: source.copy, places: page.places, outcomeOf, now: seconds() });
  if (said.type !== "page") {
    early?.drop();
    return without(visit, frame, said, compose);
  }

  const panels = await panelsOf(said.text, place, early, ask);
  panels.keep();
  const { words, read } = withPanelRead(said, panels.read);
  if (words.type !== "page") return without(visit, frame, words, compose);
  const composed = compose(framed(frame, words, seconds()), read.answer, panels.copies);
  if (composed.page === "not_found") return without(visit, frame, { type: "no_page" }, compose);
  if (!composed.bare) return visit.serve(composed, read.reason, place === "home" ? "page" : undefined);
  // Nothing of it shows. If its plan is known, that is the same as no such Page (D-382).
  if (read.answer.type === "planned") return without(visit, frame, { type: "no_page" }, compose);
  return without(visit, frame, { type: "unplanned", reason: read.reason }, compose);
}

/** The answer for the Page that shows: the early read's if it was made for the same Blocks, or a new one in the time that is left. */
function panelsOf(text: PageText, place: "home" | "path", early: PanelAsk | null, ask: (text: PageText) => PanelAsk): Promise<PanelRead> {
  if (early?.blocksText === JSON.stringify({ place, blocks: text.blocks })) return early.done;
  early?.drop();
  return ask(text).done;
}

interface Source {
  readonly copy: (Copy & { readonly text: PageText }) | null;
  readonly asked: Promise<SourceAnswer>;
  /** The answer's Copy is stored, removed or tried once more after the response. */
  readonly keep: (answer: SourceAnswer) => void;
}

/** Looks up the Page's Copy, then asks for the Page. Only a fresh Copy, or a key that rests, spares Fugue the read; Lockdown and Fugue's state are asked for every time. */
async function openSource(visit: Visit, { name, places }: FuguePage): Promise<Source> {
  const { pages, resting, now } = visit;
  const [argsText, key, holder] = [JSON.stringify(name), sourceKey(SOURCE, name), Symbol("source") as Holder];
  const keys = new Map(key === null ? [] : [[key, pageKind(places)]]);
  const copies = usable(await visit.find(keys.keys()), keys, pages.copyStaleSecs, Math.floor(now() / 1000));
  const [kept] = copies.values();
  const text = kept === undefined ? null : readPageText(kept.value, places);
  const copy = kept === undefined || text === null ? null : { ...kept, text };

  const spared = key !== null && ((copy !== null && Math.floor(now() / 1000) - copy.madeAt <= pages.copyFreshSecs) || resting.rests(key, now()));
  const held = new Set([...keys.keys()].filter((k) => !spared && retry(visit, k, holder)));
  const read = { kind: SOURCE, argsText, requestId: visit.requestId };
  // Overture waits past Cadence's deadline, up to the end of the reads: a Fugue that hangs is then Cadence's word, not silence, and its Copy may show.
  const deadlineMs = Math.max(1, Math.floor(Math.min(pages.sourceDeadlineMs, visit.readLeft() - pages.readDeadlineMs / 2)));
  const asked = askSource(visit.publicChat, { ...read, deadlineMs, waitMs: visit.readLeft(), copyKeys: spared ? [key] : [] });

  const results = (answer: SourceAnswer) => {
    const own = key === null ? null : fuguesAnswer(answer, key);
    return own === null ? [] : [own];
  };
  const keep = (answer: SourceAnswer) => {
    const after = afterRead({ results: results(answer), keys, copies, held, holder, now: now(), copyFreshSecs: pages.copyFreshSecs }, resting);
    settle(visit, after, keys, holder, async (_, times) => results(await askSource(visit.publicChat, { ...read, ...times, copyKeys: [] })));
  };
  return { copy, asked, keep };
}

type NoWords = Exclude<Words, { type: "page" }> | { readonly type: "unplanned"; readonly reason: string | null };

/** What goes out with none of the Page's words: on `/` the config's own home page, elsewhere a 404 or a 503. */
function without(visit: Visit, frame: PageFrame, words: NoWords, compose: (input: PageFrame, answer: PageAnswer) => ComposedPage): ServedPage | null {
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
