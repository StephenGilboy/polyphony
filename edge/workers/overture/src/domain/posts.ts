// What decides whether the site has reading pages (FUG-0010, D-438). Pure.
// Every page, link, header and line that names one asks here.
import type { SpineFlags } from "./compose/spine.ts";
import type { SiteConfig } from "./config.ts";
import type { HeadLink } from "./home.ts";

/** The list of Posts. */
export const POSTS_PATH = "/posts";

/** What a Post's own address starts with, before its slug. */
export const POSTS_PREFIX = "/posts/";

/** The feeds, which open together with the list. */
export const ATOM_PATH = "/feed.xml";
export const JSON_FEED_PATH = "/feed.json";

/** Each feed's media type, in its own answer and wherever a page names it. */
export const FEED_TYPES = { atom: "application/atom+xml", json: "application/feed+json" } as const;
export type FeedFormat = keyof typeof FEED_TYPES;

/** The feeds as a page's head names them, for a reader app that is given the page's address; none unless they are offered. */
export const feedLinks = (origin: string, { postsPage }: Pick<SpineFlags, "postsPage">): readonly HeadLink[] =>
  postsPage
    ? [
        { rel: "alternate", href: `${origin}${ATOM_PATH}`, type: FEED_TYPES.atom },
        { rel: "alternate", href: `${origin}${JSON_FEED_PATH}`, type: FEED_TYPES.json },
      ]
    : [];

/**
 * Whether the reading pages' routes are open: off until FUG-0010's PR 4,
 * which adds their rows to the route table and removes this. While it is off
 * the router answers 404 for them, and nothing names one.
 */
export const POSTS_LIVE: boolean = false;

/** Whether the pages can be read here: open, composed pages on, and Fugue live. */
export const postsOffered = (open: boolean, pagesOn: boolean, live: SiteConfig["live"]): boolean => open && pagesOn && live.includes("motif-fugue");
