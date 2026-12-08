// Generated from crates/fugue-wasm/schema/unpublished_entry.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What the index keeps of an unpublished Post: its last revision, feed
 * revision and feed time; no version and no content.
 */
export interface UnpublishedEntry {
  /**
   * When it last entered the Feed.
   */
  feed_at: string;
  /**
   * The revision at which it last entered the Feed.
   */
  feed_revision: number;
  /**
   * The last revision it was listed at.
   */
  revision: number;
  /**
   * The slug.
   */
  slug: string;
}
