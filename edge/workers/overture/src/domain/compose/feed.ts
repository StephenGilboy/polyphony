// The feeds from `fugue.latest`'s answer (FUG-0010, D-438): one model, and a
// printer for Atom (RFC 4287) and one for JSON Feed 1.1. Pure. An entry is a
// Post's title, summary and address, never its whole text. Every address
// comes from the site's configured origin; the licence's is held to the rule
// for a Post's own links (D-439).
import { attr, html } from "../escape.ts";
import { ATOM_PATH, FEED_TYPES, type FeedFormat, JSON_FEED_PATH, POSTS_PATH } from "../posts.ts";
import { latestPosts } from "./panels/latest.ts";
import { licenceOf } from "./panels/read.ts";
import { fields, liveHref } from "./text.ts";

export interface FeedSite {
  readonly origin: string;
  readonly siteName: string;
  readonly ownerName: string;
}

export interface FeedEntry {
  /** The Post's own page: its id too, since a Post keeps its address. */
  readonly address: string;
  readonly title: string;
  readonly summary: string;
  /** When it was last announced, `2026-12-12T09:30:00Z`. */
  readonly updated: string;
}

export interface FeedModel {
  readonly site: FeedSite;
  readonly title: string;
  /** The licence in words, its address among them when it may be a link. */
  readonly rights: string;
  readonly licence: string | null;
  readonly entries: readonly FeedEntry[];
}

/** Null when the answer isn't the shape, as for the list at /posts: the two share a Copy. */
export function feedModel(value: unknown, site: FeedSite): FeedModel | null {
  const [posts, terms] = [latestPosts(value), licenceOf(fields(value)?.licence)];
  if (posts === null || terms === null) return null;
  const licence = liveHref(terms.url);
  return {
    site,
    title: `Posts - ${site.siteName}`,
    rights: `Licence: ${terms.name}${licence === null ? "" : ` (${licence})`}. ${terms.notice}`,
    licence,
    entries: posts.map(({ path, title, summary, announced }) => ({ address: `${site.origin}${path}`, title, summary, updated: announced })),
  };
}

/** What XML 1.0 can't hold, even escaped: one of them makes a whole feed unreadable. */
const NOT_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;
const xmlText = (s: string) => html(s.replace(NOT_XML, ""));
const xmlAttr = (s: string) => attr(s.replace(NOT_XML, ""));

/** `readAt`, in Unix seconds, dates a feed without entries, which has no newest one. */
function atom({ site, title, rights, licence, entries }: FeedModel, readAt: number): string {
  // Fugue's times all have one form, so the latest is the last by its letters.
  const updated = entries.map((e) => e.updated).sort().at(-1) ?? new Date(readAt * 1000).toISOString().replace(".000Z", "Z");
  const link = (rel: string, href: string, type?: string) => `<link rel="${rel}" href="${xmlAttr(href)}"${type === undefined ? "" : ` type="${type}"`}/>`;
  const element = (name: string, text: string) => `<${name}>${xmlText(text)}</${name}>`;
  return `${[
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    element("id", `${site.origin}${ATOM_PATH}`),
    element("title", title),
    element("updated", updated),
    `<author>${element("name", site.ownerName)}</author>`,
    link("self", `${site.origin}${ATOM_PATH}`, FEED_TYPES.atom),
    link("alternate", `${site.origin}${POSTS_PATH}`, "text/html"),
    ...(licence === null ? [] : [link("license", licence)]),
    element("rights", rights),
    ...entries.flatMap((e) => ["<entry>", element("id", e.address), element("title", e.title), element("updated", e.updated), link("alternate", e.address, "text/html"), element("summary", e.summary), "</entry>"]),
    "</feed>",
  ].join("\n")}\n`;
}

/** The format has no member for a licence, so the feed's description says it. */
function json({ site, title, rights, entries }: FeedModel): string {
  const feed = {
    version: "https://jsonfeed.org/version/1.1",
    title,
    home_page_url: `${site.origin}${POSTS_PATH}`,
    feed_url: `${site.origin}${JSON_FEED_PATH}`,
    description: rights,
    authors: [{ name: site.ownerName }],
    items: entries.map((e) => ({ id: e.address, url: e.address, title: e.title, content_text: e.summary, date_modified: e.updated })),
  };
  return `${JSON.stringify(feed, null, 2)}\n`;
}

export const printFeed = (format: FeedFormat, model: FeedModel, readAt: number): string => (format === "atom" ? atom(model, readAt) : json(model));
