// Generated from crates/fugue-core/schema/post_index.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type NotDiscoverable = false;

/**
 * The list of current Posts and their versions, for one environment. Only
 * [`accept_post_index`] makes one.
 */
export interface PostIndex {
  /**
   * The environment it was signed for.
   */
  environment: "local" | "staging" | "production";
  /**
   * One more than the last signed index's.
   */
  generation: number;
  /**
   * The listed Posts.
   */
  posts: IndexEntry[];
  /**
   * What is kept of every Post listed once and then unpublished; never
   * dropped.
   */
  unpublished: UnpublishedEntry[];
}
/**
 * One Post in the index: its slug, the hash of its current version's bytes,
 * that version's revision, and the revision and time at which it last
 * entered the Feed.
 */
export interface IndexEntry {
  /**
   * Whether the blog's lists, feeds and search show it (FUG-0017).
   * Written only as `false`; an entry without it is discoverable.
   */
  discoverable?: NotDiscoverable | null;
  /**
   * When it last entered the Feed: that revision's published or updated
   * time.
   */
  feed_at: string;
  /**
   * The revision at which it last entered the Feed; at most `revision`.
   */
  feed_revision: number;
  /**
   * The revision.
   */
  revision: number;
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
