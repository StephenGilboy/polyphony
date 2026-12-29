// One request for a composed page (OVT-0010, OVT-0011): its clock and what
// is left of its times, its Copies and Resting table, its log line and the
// work it leaves for after the response. The line holds fixed words only:
// never a Page's name or Blocks, a key, an argument or a Motif's text, nor
// how many Panels Cadence left out.
import type { PagesConfig } from "../../domain/compose/config.ts";
import type { ComposedPage, Copy } from "../../domain/compose/page.ts";
import { type RestingKeys, type RestingTables, restingTables } from "../../domain/compose/resting.ts";
import { addressOf, withPicture } from "../../domain/head.ts";
import { type HomeSource, canonicalLink, composedHeaders } from "../../domain/headers.ts";
import type { Format } from "../../domain/negotiate.ts";
import { renderPage } from "../../domain/render-html.ts";
import { renderMarkdownPage } from "../../domain/render-markdown.ts";
import type { PictureAsk } from "../picture/file.ts";
import { ownPicture, servePagePicture } from "../picture/page.ts";
import { copyStore } from "./copies.ts";

export type PageOutcome = "page_ok" | "page_degraded" | "page_paused" | "page_unavailable" | "page_copy_failed";
export const PAGE_OUTCOMES = ["page_ok", "page_degraded", "page_paused", "page_unavailable", "page_copy_failed"] as const satisfies readonly PageOutcome[];

export interface PageLine {
  readonly request_id: string;
  /** Fixed words; for a picture the last one says whether its file was drawn, kept from before, or not sent. */
  readonly reason: string | null;
  readonly status: number;
  readonly duration_ms: number;
}

/** What went wrong with a Copy after the response, in fixed words. */
export type CopyFault = "store" | "remove" | "home_store" | "home_remove";

export type PageLog = (outcome: PageOutcome, line: PageLine) => void;

/** What every read for an address is asked under. */
export interface AskedRead {
  readonly pages: PagesConfig;
  /** The deploy's environment and origin: where its Copies are kept. */
  readonly environment: string;
  readonly origin: string;
  readonly hsts: boolean;
  /** When the request arrived, in milliseconds. */
  readonly startedMs: number;
}

/** What every composed page is asked and served under. */
export interface Asked extends AskedRead {
  /** The page, its Markdown twin, or its picture for shared links, whose request also says if its file is needed. */
  readonly format: Format | PictureAsk;
}

/** What the log says of an answer: a page's, or a feed's. */
export interface Answered {
  readonly page: "ok" | "paused";
  readonly degraded: boolean;
  readonly status: number;
  readonly reasons: readonly string[];
}

/** What a page takes from outside: the request's waitUntil, and in tests the clock (milliseconds) and the Resting tables. */
export interface PageDeps {
  readonly waitUntil?: ((p: Promise<unknown>) => void) | undefined;
  readonly now?: () => number;
  readonly resting?: RestingTables;
}

export interface ServedPage {
  readonly status: number;
  readonly body: string;
  /** A picture's file, in place of a body; null when only the headers go out. */
  readonly file?: Uint8Array | null;
  readonly headers: Record<string, string>;
}

/** A log reason holds at most 128 characters, so a page names its first few. */
const MAX_REASONS = 3;

/** The longest wait, after the response, for the Copies already kept. */
const KEPT_LOOKUP_MS = 1_000;

/**
 * This isolate's Resting tables: made once, since a deploy's times don't
 * change. They are all that one page's visit leaves in the isolate for
 * another's. Anything added beside them that can stop a read is kept for
 * each place too, or a flood on one count reaches the other (D-442).
 */
let isolateResting: RestingTables | undefined;

export interface Visit {
  readonly publicChat: unknown;
  readonly pages: PagesConfig;
  readonly requestId: string;
  /** The Resting table of the page's place. */
  readonly resting: RestingKeys;
  /** Now, in milliseconds. */
  readonly now: () => number;
  /** Milliseconds until the page goes out with what it has. */
  readonly left: () => number;
  /** Milliseconds until every read is over. */
  readonly readLeft: () => number;
  /** The Copies of `keys`, as far as they are found in the time all the page's lookups share. */
  readonly find: (keys: Iterable<string>) => Promise<Map<string, Copy>>;
  /** Stores and removes the Copies of a read asked for at `askedMs` (milliseconds), which dates them: one from a read asked for later stays. Tells the log which of the two failed: never why, or for which key. */
  readonly change: (store: ReadonlyMap<string, unknown>, remove: readonly string[], askedMs: number) => Promise<void>;
  /** Says in the log that a Copy couldn't be changed. */
  readonly copyFailed: (what: CopyFault) => void;
  /** Work for after the response. */
  readonly later: (work: Promise<unknown>) => void;
  /** Puts the answer's line in the log. `reason` says what it lacks as a whole, instead of each Panel's own; `more` comes after either. */
  readonly answered: (page: Answered, reason: string | null, ...more: string[]) => void;
}

export interface PageVisit extends Visit {
  /** The page as a Response's parts, with its line in the log. `reason` says what it lacks as a whole, instead of each Panel's own. Null when the page's picture was asked for and it has none of its own. */
  readonly serve: (page: Extract<ComposedPage, { view: unknown }>, reason: string | null, homeSource?: HomeSource) => Promise<ServedPage | null>;
}

export function openVisit(publicChat: unknown, place: "home" | "path", asked: Asked, log: PageLog, deps: PageDeps): PageVisit {
  const { pages, format, hsts } = asked;
  const visit = openRead(publicChat, place, asked, log, deps);
  return {
    ...visit,
    async serve(page, reason, homeSource) {
      if (typeof format !== "string") {
        const picture = await servePagePicture(page, format, hsts, pages.retrySecs, { environment: asked.environment, origin: asked.origin, waitUntil: visit.later });
        if (picture === null) return null;
        visit.answered({ ...page, status: picture.status }, reason, `picture_${picture.how}`);
        return { status: picture.status, body: "", file: picture.file, headers: picture.headers };
      }
      const own = format === "markdown" ? null : await ownPicture(page.view);
      const body = format === "markdown" ? renderMarkdownPage(page.view) : renderPage(own === null ? page.view : withPicture(page.view, { version: own.version, alt: own.layout.alt }));
      visit.answered(page, reason);
      return { status: page.status, body, headers: { ...composedHeaders(format, hsts, page, pages.retrySecs, homeSource), ...canonicalLink(format, addressOf(page.view)) } };
    },
  };
}

/** A visit whose answer isn't a page: a feed's. */
export function openRead(publicChat: unknown, place: "home" | "path", asked: AskedRead, log: PageLog, deps: PageDeps): Visit {
  const { pages, startedMs } = asked;
  const now = deps.now ?? Date.now;
  const requestId = crypto.randomUUID();
  const until = (ms: number) => Math.max(0, startedMs + ms - now());
  const store = copyStore(asked.environment, asked.origin, pages.copyStaleSecs);
  // Half of what the page has beyond the reads' own time, so slow lookups can't cost the reads theirs.
  let lookupMs = (pages.pageDeadlineMs - pages.readDeadlineMs) / 2;
  let status = 200;
  const line = (reason: string | null): PageLine => ({ request_id: requestId, reason, status, duration_ms: now() - startedMs });
  const left = () => until(pages.pageDeadlineMs);
  const copyFailed = (what: CopyFault) => log("page_copy_failed", line(what));

  return {
    publicChat,
    pages,
    requestId,
    resting: (deps.resting ?? (isolateResting ??= restingTables(pages)))[place],
    now,
    left,
    readLeft: () => until(pages.readDeadlineMs),
    async find(keys) {
      const from = now();
      const found = await store.find(keys, Math.min(left(), lookupMs));
      lookupMs = Math.max(0, lookupMs - (now() - from));
      return found;
    },
    async change(put, remove, askedMs) {
      const madeAt = Math.floor(askedMs / 1000);
      const kept = put.size === 0 ? new Map<string, Copy>() : await store.find(put.keys(), KEPT_LOOKUP_MS);
      // One dated ahead is no Copy, so it is no reason to keep it.
      const newer = (key: string) => {
        const at = kept.get(key)?.madeAt ?? 0;
        return at > madeAt && at * 1000 <= now();
      };
      await Promise.all([
        ...[...put].filter(([key]) => !newer(key)).map(([key, value]) => store.put(key, { madeAt, value }).catch(() => copyFailed("store"))),
        ...remove.map((key) => store.remove(key).catch(() => copyFailed("remove"))),
      ]);
    },
    copyFailed,
    later: (work) => deps.waitUntil?.(work),
    answered(page, reason, ...more) {
      status = page.status;
      const outcome = page.page === "paused" ? "page_paused" : page.status === 503 ? "page_unavailable" : page.degraded ? "page_degraded" : "page_ok";
      const reasons = [...(reason === null ? page.reasons.slice(0, MAX_REASONS) : [reason]), ...more];
      log(outcome, line(reasons.length === 0 ? null : reasons.join(":")));
    },
  };
}
