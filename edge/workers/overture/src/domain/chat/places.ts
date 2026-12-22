// Where a chat answer may link (OVT-0006, D-375). Pure. The places are the
// ones the site config already names: the site's origin as a whole (it is
// MCP_URL's origin), and each configured link as a path prefix on its own
// origin. A configured href that isn't absolute https without credentials
// names no place (SITE_LINKS and SHOWCASE hrefs are only length-checked);
// a query or fragment is dropped. The page's renderer (chat.js) matches a
// link against these; one that matches none shows as text.
import type { SiteConfig } from "../config.ts";
import { safeHref } from "../escape.ts";

export interface LinkPlace {
  readonly origin: string;
  /** The path a link must equal or continue after a `/`; null for the whole origin. */
  readonly prefix: string | null;
  /** Only the prefix's own path, nothing under it: a configured link to a foreign origin's root (FU-784). */
  readonly exact?: true;
}

export function linkPlaces(config: SiteConfig): LinkPlace[] {
  const out: LinkPlace[] = [{ origin: config.origin, prefix: null }];
  const hrefs = [...config.links.map((l) => l.href), ...(config.showcase?.links ?? []).map((l) => l.href), config.contactHref];
  for (const href of hrefs) {
    const safe = safeHref(href);
    if (safe === null) continue;
    const u = new URL(safe);
    if (u.origin === config.origin) continue;
    // FU-784: trailing slashes are dropped, so /a/ and /a name one place; a
    // foreign root (any path of only slashes, such as // too) names only its
    // own page, never the whole origin.
    const path = u.pathname.replace(/\/+$/, "");
    const place: LinkPlace = path === "" ? { origin: u.origin, prefix: "/", exact: true } : { origin: u.origin, prefix: path };
    if (out.some((p) => p.origin === place.origin && p.prefix === place.prefix)) continue;
    out.push(place);
  }
  return out;
}

/**
 * Whether a parsed URL is one of `places`. The same rule as chat.js's
 * `linkAllowed`, which runs in the browser and can't be imported here; both
 * are tested over one table (test/fixtures/links.ts).
 */
export function linkAllowed(u: URL, places: readonly LinkPlace[]): boolean {
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "") return false;
  return places.some((p) => {
    if (p.origin !== u.origin) return false;
    if (p.prefix === null) return true;
    if (p.prefix === "") return false;
    if (u.pathname === p.prefix) return true;
    if (p.exact === true) return false;
    return u.pathname.startsWith(p.prefix.endsWith("/") ? p.prefix : `${p.prefix}/`);
  });
}
