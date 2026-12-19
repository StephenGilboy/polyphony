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
}

export function linkPlaces(config: SiteConfig): LinkPlace[] {
  const out: LinkPlace[] = [{ origin: config.origin, prefix: null }];
  const hrefs = [...config.links.map((l) => l.href), ...(config.showcase?.links ?? []).map((l) => l.href), config.contactHref];
  for (const href of hrefs) {
    const safe = safeHref(href);
    if (safe === null) continue;
    const u = new URL(safe);
    if (u.origin === config.origin) continue;
    if (out.some((p) => p.origin === u.origin && p.prefix === u.pathname)) continue;
    out.push({ origin: u.origin, prefix: u.pathname });
  }
  return out;
}
