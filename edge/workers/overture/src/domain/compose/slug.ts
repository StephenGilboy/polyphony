// Which addresses under /pages/ may name a Page (OVT-0011). Pure. Fugue's own
// form for a slug (`PostSlug`, crates/fugue-core/src/ids.rs): anything else
// is no Page, so nothing is asked about it.

const MAX_CHARS = 64;

export const isPageSlug = (s: string): boolean => s.length <= MAX_CHARS && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
