// The R2 key layout for Fugue's writing (FUG-0003, FUG-0014), defined once.
// Pure, and loads nothing: the daily check of the backups reads it where
// fugue-core's WASM isn't built (OPS-0005).

export const INDEX_KEY = "index/current";
/** The signed Page index (FUG-0014): its own key and floor, beside the Post index. */
export const PAGE_INDEX_KEY = "pages/index/current";

/** The R2 key of a Page version's text (64 hex characters, so never `index/current`). */
export function pageKey(version: string): string {
  return `pages/${version}`;
}

/** The R2 key of a Post version's text. */
export function postKey(version: string): string {
  return `posts/${version}`;
}
