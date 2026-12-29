// Generated from crates/fugue-wasm/schema/unpublished_entry.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type NotDiscoverable = false;

/**
 * What the index keeps of an unpublished Post: its last revision, feed
 * revision, feed time and mark; no version and no content.
 */
export interface UnpublishedEntry {
  /**
   * Whether it is discoverable when published again (FUG-0017). Written
   * only as `false`.
   */
  discoverable?: NotDiscoverable | null;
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
