// `fugue.latest`'s answer (OVT-0010): Fugue's newest Posts and Notes. Pure.
// As the home page's Panel, and as the Posts alone for the list at /posts
// (posts.ts) and the feeds (feed.ts). All hold the items to one shape, since
// they share a Copy. A featured Response comes with only its id, so it isn't shown.
import type { LinkPlace } from "../../chat/places.ts";
import type { Block } from "../../home.ts";
import { POSTS_PATH, POSTS_PREFIX } from "../../posts.ts";
import type { PanelKind } from "../page.ts";
import { isPageSlug } from "../slug.ts";
import { type Fields, day, each, fields, line, outline, textBlocks, words } from "../text.ts";

export interface LatestPost {
  /** Its own page's path. */
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  /** When it was last announced: as Fugue wrote it, `2026-12-12T09:30:00Z`, and in words. */
  readonly announced: string;
  readonly day: string;
}

function post(f: Fields): LatestPost | null {
  const [title, summary, on] = [line(f.title), line(f.summary), day(f.feed_at)];
  if (title === null || summary === null || on === null || typeof f.feed_at !== "string" || typeof f.slug !== "string" || !isPageSlug(f.slug)) return null;
  return { path: `${POSTS_PREFIX}${f.slug}`, title, summary, announced: f.feed_at, day: on };
}

type Item = { readonly post: LatestPost } | { readonly blocks: readonly Block[] };

function item(v: unknown, places: readonly LinkPlace[]): Item | null {
  const f = fields(v);
  switch (f?.kind) {
    case "post": {
      const found = post(f);
      return found === null ? null : { post: found };
    }
    case "note": {
      const [text, on] = [textBlocks(f.text, places, outline(3)), day(f.published)];
      if (text === null || on === null) return null;
      // A Note has no title: its day is its heading, so a reader can move from item to item.
      return { blocks: text.length === 0 ? [] : [{ kind: "heading", level: 3, inline: [words(`Note, ${on}`)] }, ...text] };
    }
    case "featured":
      return { blocks: [] };
    default:
      return null;
  }
}

const bodyOf = (value: unknown) => fields(fields(value)?.body);

/** An answer's items in Fugue's order, or null if any isn't the shape. */
const items = (value: unknown, places: readonly LinkPlace[]): readonly Item[] | null => each(bodyOf(value)?.items, (i) => item(i, places));

/** The Posts among the items, or null if the answer isn't the shape. */
export const latestPosts = (value: unknown): readonly LatestPost[] | null => items(value, [])?.flatMap((i) => ("post" in i ? [i.post] : [])) ?? null;

/** What to say of an answer without a Post: only Fugue's answer from before anything was ever published has no items and no cursor (FUG-0011). */
export function noPosts(value: unknown): string {
  const body = bodyOf(value);
  const never = Array.isArray(body?.items) && body.items.length === 0 && (body.cursor ?? null) === null;
  return never ? "Nothing has been published yet." : "There are no posts in this list right now.";
}

const shown = ({ path, title, summary, day }: LatestPost, linked: boolean): Block[] => [
  { kind: "heading", level: 3, inline: [linked ? { kind: "page", label: title, path } : words(title)] },
  { kind: "paragraph", role: "date", inline: [words(day)] },
  { kind: "paragraph", inline: [words(summary)] },
];

/** `linked`: whether the reading pages are offered. */
export const latestKind = (places: readonly LinkPlace[], linked: boolean): PanelKind => ({
  heading: "Latest posts and notes",
  motif: "Fugue",
  missing: "The latest posts and notes can't be loaded right now.",
  empty: noPosts,
  blocks: (value) => {
    const blocks = items(value, places)?.flatMap((i) => ("post" in i ? shown(i.post, linked) : i.blocks)) ?? null;
    if (blocks === null || blocks.length === 0 || !linked) return blocks;
    return [...blocks, { kind: "paragraph", inline: [{ kind: "page", label: "All posts", path: POSTS_PATH }] }];
  },
});
