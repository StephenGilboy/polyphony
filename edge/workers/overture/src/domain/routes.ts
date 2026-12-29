// Overture's routing (D-44, D-80, D-260; the chat's routes, OVT-0005). Pure. Exact, case-sensitive
// matches on its own paths; everything else is 404, so a route that reaches
// Overture by mistake serves nothing. Plain HTTP is redirected for GET and
// HEAD on an owned path, to the configured origin, never the request's host.
import { isPageSlug } from "./compose/slug.ts";
import { ATOM_PATH, type FeedFormat, JSON_FEED_PATH, POSTS_LIVE, POSTS_PATH, POSTS_PREFIX } from "./posts.ts";

/** The page shell's assets, served at /connect/assets/<name> (D-261); the manifest in @polyphony/site-shell names the same. */
export const ASSET_NAMES = ["tokens.css", "overture.css", "accent.js", "page.js", "chat.js", "favicon.svg", "preview.png"] as const;
export type AssetName = (typeof ASSET_NAMES)[number];

export const ASSETS_PREFIX = "/connect/assets/";

/** The site's own picture for shared links (OVT-0016): drawn from the site config, so not one of the shell's files. */
const SITE_PICTURE = "site-preview.png";
export const SITE_PICTURE_PATH = `${ASSETS_PREFIX}${SITE_PICTURE}`;

export const PAGES_PREFIX = "/pages/";

/** A draft's page by its link's secret (FUG-0019, D-463). */
export const DRAFT_PREFIX = "/draft/";

/** Whatever follows /draft/: whether it opens a draft is Fugue's to say, so a malformed secret gets a wrong one's answer. */
export interface DraftRoute {
  readonly kind: "draft";
  readonly secret: string;
}

/** A Post's own page by its slug, its Markdown twin (FUG-0010, D-438) or its picture for shared links (OVT-0016). */
export interface PostRoute {
  readonly kind: "post" | "post-twin" | "post-picture";
  readonly slug: string;
}

/** The list of Posts, or its Markdown twin (FUG-0010, D-438). */
export interface PostsRoute {
  readonly kind: "posts" | "posts-twin";
}

/** A feed of the newest Posts; it has no Markdown twin (FUG-0010, D-438). */
export interface FeedRoute {
  readonly kind: "feed";
  readonly feed: FeedFormat;
}

export type Route =
  | DraftRoute
  | FeedRoute
  | PostRoute
  | PostsRoute
  | { readonly kind: "home" }
  | { readonly kind: "home-twin" }
  | { readonly kind: "privacy" }
  | { readonly kind: "privacy-twin" }
  | { readonly kind: "terms" }
  | { readonly kind: "terms-twin" }
  | PageRoute
  | { readonly kind: "robots" }
  | { readonly kind: "asset"; readonly name: AssetName }
  | { readonly kind: "site-picture" }
  | { readonly kind: "chat-page" }
  | { readonly kind: "chat"; readonly name: ChatRouteName }
  | { readonly kind: "redirect"; readonly location: string }
  | { readonly kind: "method-not-allowed" }
  | { readonly kind: "not-found" };

/** The chat's routes (OVT-0005), each answered only to a same-origin POST of JSON (domain/chat/request.ts). */
export const CHAT_PATHS = { "/chat/session": "session", "/chat/turn": "turn" } as const;
export type ChatRouteName = (typeof CHAT_PATHS)[keyof typeof CHAT_PATHS];

/** A Fugue Page by its slug, its Markdown twin (OVT-0011, D-383) or its picture for shared links (OVT-0016). Whether there is such a Page is Fugue's to say. */
export interface PageRoute {
  readonly kind: "page" | "page-twin" | "page-picture";
  readonly slug: string;
}

type Owned =
  | DraftRoute
  | FeedRoute
  | PostRoute
  | PostsRoute
  | { readonly kind: "home" }
  | { readonly kind: "home-twin" }
  | { readonly kind: "privacy" }
  | { readonly kind: "privacy-twin" }
  | { readonly kind: "terms" }
  | { readonly kind: "terms-twin" }
  | { readonly kind: "chat-page" }
  | PageRoute
  | { readonly kind: "robots" }
  | { readonly kind: "asset"; readonly name: AssetName }
  | { readonly kind: "site-picture" };

/**
 * Every path Overture answers, with CHAT_PATHS above: `owned` reads only
 * these two and, once open, the reading pages' two below. The catch-all route brings Overture every path (D-425), so a
 * path added here is live on both hosts unless config keeps it off. The
 * tests need a route table row for each, and a 404 on production from each
 * that production doesn't route by name (FU-945). A prefix row names all
 * that starts with it: `/chat*` would name a `/chat-history`. A path
 * answered before `route` is in neither table, so no test would see it:
 * answer none there.
 */
export const OWNED_EXACT = {
  "/": { kind: "home" },
  "/index.md": { kind: "home-twin" },
  "/privacy": { kind: "privacy" },
  "/privacy.md": { kind: "privacy-twin" },
  "/terms": { kind: "terms" },
  "/terms.md": { kind: "terms-twin" },
  // The crawlers' rules (FU-909); no Markdown twin.
  "/robots.txt": { kind: "robots" },
  // The chat page (OVT-0006); it has no Markdown twin.
  "/chat": { kind: "chat-page" },
} as const satisfies Readonly<Record<string, Owned>>;

/** What Overture owns under a prefix, from the rest of the path. */
export const OWNED_PREFIXES = {
  [ASSETS_PREFIX]: asset,
  [PAGES_PREFIX]: fuguePage,
  [DRAFT_PREFIX]: (secret: string): DraftRoute => ({ kind: "draft", secret }),
} as const satisfies Readonly<Record<string, (rest: string) => Owned | null>>;

/** The reading pages and feeds (FUG-0010), owned only while `postsLive`: PR 4 moves them into the tables above, with their route rows. */
export const POSTS_EXACT = {
  [POSTS_PATH]: { kind: "posts" },
  [`${POSTS_PATH}.md`]: { kind: "posts-twin" },
  [ATOM_PATH]: { kind: "feed", feed: "atom" },
  [JSON_FEED_PATH]: { kind: "feed", feed: "json" },
} as const satisfies Readonly<Record<string, Owned>>;
export const POSTS_PREFIXES = { [POSTS_PREFIX]: post } as const satisfies Readonly<Record<string, (rest: string) => Owned | null>>;

function owned(path: string, postsLive: boolean): Owned | null {
  if (Object.hasOwn(OWNED_EXACT, path)) return OWNED_EXACT[path as keyof typeof OWNED_EXACT];
  if (postsLive && Object.hasOwn(POSTS_EXACT, path)) return POSTS_EXACT[path as keyof typeof POSTS_EXACT];
  for (const [prefix, read] of Object.entries({ ...OWNED_PREFIXES, ...(postsLive ? POSTS_PREFIXES : {}) })) if (path.startsWith(prefix)) return read(path.slice(prefix.length));
  return null;
}

function asset(rest: string): Owned | null {
  if (rest === SITE_PICTURE) return { kind: "site-picture" };
  const name = ASSET_NAMES.find((n) => n === rest);
  return name === undefined ? null : { kind: "asset", name };
}

/** What a page answers as beside its HTML, by the end of its address. */
const FORMS = { ".md": "-twin", ".png": "-picture" } as const;
type Form = "" | (typeof FORMS)[keyof typeof FORMS];

/** Nothing is decoded: a slug has none of the characters an address would encode, nor a form's dot. Posts and Pages have the same form. */
function slugged(name: string): { readonly slug: string; readonly form: Form } | null {
  const [end, form] = Object.entries(FORMS).find(([e]) => name.endsWith(e)) ?? ["", "" as const];
  const slug = name.slice(0, name.length - end.length);
  return isPageSlug(slug) ? { slug, form } : null;
}

function fuguePage(name: string): PageRoute | null {
  const at = slugged(name);
  return at === null ? null : { kind: `page${at.form}`, slug: at.slug };
}

function post(name: string): PostRoute | null {
  const at = slugged(name);
  return at === null ? null : { kind: `post${at.form}`, slug: at.slug };
}

/**
 * `url` is the request's parsed URL (dot segments already resolved by the
 * URL parser); `origin` the configured https origin.
 */
export function route(method: string, url: { readonly protocol: string; readonly pathname: string; readonly search: string }, origin: string, postsLive: boolean = POSTS_LIVE): Route {
  // The chat's routes take POST, which the page routes refuse; their own gate checks the method, the scheme and the origin.
  if (Object.hasOwn(CHAT_PATHS, url.pathname)) return { kind: "chat", name: CHAT_PATHS[url.pathname as keyof typeof CHAT_PATHS] };
  const target = owned(url.pathname, postsLive);
  if (target === null) return { kind: "not-found" };
  const readOnly = method === "GET" || method === "HEAD";
  if (!readOnly) return { kind: "method-not-allowed" };
  if (url.protocol !== "https:") return { kind: "redirect", location: `${origin}${url.pathname}${url.search}` };
  return target;
}
