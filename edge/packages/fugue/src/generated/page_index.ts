// Generated from crates/fugue-core/schema/page_index.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A named place on the site that one published Page fills. The list is
 * closed: `home` only.
 */
export type Slot = "home";

/**
 * The signed list of published Pages for one environment. Only
 * [`accept_page_index`] makes one.
 */
export interface PageIndex {
  /**
   * The environment it was signed for.
   */
  environment: "local" | "staging" | "production";
  /**
   * One more than the last signed Page index's.
   */
  generation: number;
  /**
   * The published Pages.
   */
  pages: PageIndexEntry[];
  /**
   * What is kept of every Page listed once and then unpublished; never
   * dropped, so a republished Page can't go back a revision.
   */
  unpublished: PageUnpublishedEntry[];
}
/**
 * One published Page: its slug, the hash of its current version's bytes,
 * that version's revision, and the Slot it holds, if any.
 */
export interface PageIndexEntry {
  /**
   * The revision.
   */
  revision: number;
  /**
   * The Slot it holds; absent for none.
   */
  slot?: Slot | null;
  /**
   * The slug.
   */
  slug: string;
  /**
   * The SHA-256 of the current version's bytes.
   */
  version: string;
}
/**
 * What the Page index keeps of an unpublished Page: its last revision.
 */
export interface PageUnpublishedEntry {
  /**
   * The last revision it was listed at.
   */
  revision: number;
  /**
   * The slug.
   */
  slug: string;
}
