// The page shell's assets as the Home page links them: the stable paths and
// the SRI hashes from @polyphony/site-shell's manifest (D-261).
import { ASSET_MANIFEST } from "@polyphony/site-shell";
import type { PageAssets } from "../domain/home.ts";

const ref = (name: keyof typeof ASSET_MANIFEST.files) => ({ href: `${ASSET_MANIFEST.path}${name}`, integrity: ASSET_MANIFEST.files[name] });

export const PAGE_ASSETS: PageAssets = {
  tokens: ref("tokens.css"),
  site: ref("overture.css"),
  accent: ref("accent.js"),
  page: ref("page.js"),
  chat: ref("chat.js"),
  icon: `${ASSET_MANIFEST.path}favicon.svg`,
};

/** Each asset's content type, by name; never from the assets binding's guess. */
export const ASSET_TYPES: Readonly<Record<string, string>> = {
  "tokens.css": "text/css; charset=utf-8",
  "overture.css": "text/css; charset=utf-8",
  "accent.js": "text/javascript; charset=utf-8",
  "page.js": "text/javascript; charset=utf-8",
  "chat.js": "text/javascript; charset=utf-8",
  "favicon.svg": "image/svg+xml",
};
