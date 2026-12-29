// Serves the feeds (FUG-0010, D-438): the one Panel read the list at /posts
// makes, so they share its Copy and its rules. A feed that can't be shown is
// a 503 without a body, never an empty feed: a reader app would take that as
// "everything was removed".
import type { PageBlock } from "@polyphony/counterpoint";
import { type FeedSite, feedModel, printFeed } from "../../domain/compose/feed.ts";
import { subjectKind } from "../../domain/compose/post.ts";
import { subjectSeen } from "../../domain/compose/subject.ts";
import { feedHeaders, feedUnavailableHeaders } from "../../domain/headers.ts";
import { FEED_TYPES, type FeedFormat } from "../../domain/posts.ts";
import { outcomesUnder } from "./outcomes.ts";
import { askPanels } from "./panels.ts";
import { type AskedRead, type PageDeps, type PageLog, openRead } from "./visit.ts";

export interface FeedAsked extends AskedRead {
  readonly feed: FeedFormat;
  readonly site: FeedSite;
  /** The request's own header: the feed its sender already has. */
  readonly ifNoneMatch: string | null;
}

export interface ServedFeed {
  readonly status: number;
  readonly body: string | null;
  readonly headers: Record<string, string>;
}

const KIND = "fugue.latest";

/** The feed as a Response's parts, or null when Cadence doesn't offer Fugue. */
export async function serveFeed(publicChat: unknown, asked: FeedAsked, log: PageLog, deps: PageDeps = {}): Promise<ServedFeed | null> {
  const { feed, site, pages, hsts } = asked;
  const visit = openRead(publicChat, "path", asked, log, deps);
  const readModel = (value: unknown) => feedModel(value, site);
  const blocks: PageBlock[] = [{ type: "panel", kind: KIND, args: {} }];
  const { read, copies, keep } = await askPanels(visit, { place: "path", tier: "public", kinds: new Map([[KIND, subjectKind(readModel)]]) }, JSON.stringify({ place: "path", blocks })).done;
  keep();
  const seen = subjectSeen({ answer: read.answer, copies, outcomeOf: outcomesUnder(pages), now: Math.floor(visit.now() / 1000), tier: "public" }, readModel);
  if (seen.shows === "not_found") return null;
  if (seen.shows === "missing") {
    visit.answered({ page: read.answer.type === "paused" ? "paused" : "ok", degraded: true, status: 503, reasons: seen.why === null ? [] : [seen.why] }, read.reason);
    return { status: 503, body: null, headers: feedUnavailableHeaders(hsts, pages.retrySecs) };
  }
  const body = printFeed(feed, seen.value, seen.readAt);
  const etag = await etagOf(body);
  const status = has(asked.ifNoneMatch, etag) ? 304 : 200;
  visit.answered({ page: "ok", degraded: false, status, reasons: [] }, read.reason);
  return { status, body: status === 304 ? null : body, headers: feedHeaders(FEED_TYPES[feed], hsts, etag) };
}

async function etagOf(body: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return `"${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("")}"`;
}

/** Whether If-None-Match names `etag`. The comparison is the weak one (RFC 9110, 13.1.2): an edge that compresses the feed marks its tag weak. */
const has = (ifNoneMatch: string | null, etag: string): boolean => ifNoneMatch !== null && (ifNoneMatch.trim() === "*" || ifNoneMatch.split(",").some((t) => t.trim().replace(/^W\//, "") === etag));
