// Generated from crates/fugue-wasm/schema/stored_posts.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type StoredPosts = StoredPostWire[];

/**
 * A row of the full-text index's Post table.
 */
export interface StoredPostWire {
  /**
   * The slug.
   */
  slug: string;
  /**
   * The version indexed.
   */
  version: string;
}
