// Generated from crates/fugue-wasm/schema/index_entry.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type NotDiscoverable = false;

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
