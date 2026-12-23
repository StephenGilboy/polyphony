// Overture's routing (D-44, D-80, D-260; the chat's routes, OVT-0005). Pure. Exact, case-sensitive
// matches on its own paths; everything else is 404, so a route that reaches
// Overture by mistake serves nothing. Plain HTTP is redirected for GET and
// HEAD on an owned path, to the configured origin, never the request's host.
import { isPageSlug } from "./compose/slug.ts";

/** The page shell's assets, served at /connect/assets/<name> (D-261); the manifest in @polyphony/site-shell names the same. */
export const ASSET_NAMES = ["tokens.css", "overture.css", "accent.js", "page.js", "chat.js", "favicon.svg"] as const;
export type AssetName = (typeof ASSET_NAMES)[number];

export const ASSETS_PREFIX = "/connect/assets/";

export const PAGES_PREFIX = "/pages/";

export type Route =
  | { readonly kind: "home" }
  | { readonly kind: "home-twin" }
  | { readonly kind: "privacy" }
  | { readonly kind: "privacy-twin" }
  | { readonly kind: "terms" }
  | { readonly kind: "terms-twin" }
  | PageRoute
  | { readonly kind: "robots" }
  | { readonly kind: "asset"; readonly name: AssetName }
  | { readonly kind: "chat-page" }
  | { readonly kind: "chat"; readonly name: ChatRouteName }
  | { readonly kind: "redirect"; readonly location: string }
  | { readonly kind: "method-not-allowed" }
  | { readonly kind: "not-found" };

/** The chat's routes (OVT-0005), each answered only to a same-origin POST of JSON (domain/chat/request.ts). */
export const CHAT_PATHS = { "/chat/session": "session", "/chat/turn": "turn" } as const;
export type ChatRouteName = (typeof CHAT_PATHS)[keyof typeof CHAT_PATHS];

/** A Fugue Page by its slug, or its Markdown twin (OVT-0011, D-383). Whether there is such a Page is Fugue's to say. */
export interface PageRoute {
  readonly kind: "page" | "page-twin";
  readonly slug: string;
}

type Owned =
  | { readonly kind: "home" }
  | { readonly kind: "home-twin" }
  | { readonly kind: "privacy" }
  | { readonly kind: "privacy-twin" }
  | { readonly kind: "terms" }
  | { readonly kind: "terms-twin" }
  | { readonly kind: "chat-page" }
  | PageRoute
  | { readonly kind: "robots" }
  | { readonly kind: "asset"; readonly name: AssetName };

function owned(path: string): Owned | null {
  if (path === "/") return { kind: "home" };
  if (path === "/index.md") return { kind: "home-twin" };
  if (path === "/privacy") return { kind: "privacy" };
  if (path === "/privacy.md") return { kind: "privacy-twin" };
  if (path === "/terms") return { kind: "terms" };
  if (path === "/terms.md") return { kind: "terms-twin" };
  // The crawlers' rules (FU-909); no Markdown twin.
  if (path === "/robots.txt") return { kind: "robots" };
  // The chat page (OVT-0006); it has no Markdown twin.
  if (path === "/chat") return { kind: "chat-page" };
  if (path.startsWith(ASSETS_PREFIX)) {
    const name = ASSET_NAMES.find((n) => ASSETS_PREFIX + n === path);
    if (name !== undefined) return { kind: "asset", name };
  }
  return path.startsWith(PAGES_PREFIX) ? fuguePage(path.slice(PAGES_PREFIX.length)) : null;
}

/** Nothing is decoded: a slug has none of the characters an address would encode, nor the twin's dot. */
function fuguePage(name: string): PageRoute | null {
  const twin = name.endsWith(".md");
  const slug = twin ? name.slice(0, -3) : name;
  return isPageSlug(slug) ? { kind: twin ? "page-twin" : "page", slug } : null;
}

/**
 * `url` is the request's parsed URL (dot segments already resolved by the
 * URL parser); `origin` the configured https origin.
 */
export function route(method: string, url: { readonly protocol: string; readonly pathname: string; readonly search: string }, origin: string): Route {
  // The chat's routes take POST, which the page routes refuse; their own gate checks the method, the scheme and the origin.
  if (Object.hasOwn(CHAT_PATHS, url.pathname)) return { kind: "chat", name: CHAT_PATHS[url.pathname as keyof typeof CHAT_PATHS] };
  const target = owned(url.pathname);
  if (target === null) return { kind: "not-found" };
  const readOnly = method === "GET" || method === "HEAD";
  if (!readOnly) return { kind: "method-not-allowed" };
  if (url.protocol !== "https:") return { kind: "redirect", location: `${origin}${url.pathname}${url.search}` };
  return target;
}
