// Generated from crates/fugue-wasm/schema/search_sync.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One window of the search sync: what to remove from and add to the
 * full-text index, by key, and where the next window starts (`None`: from
 * the beginning again).
 */
export interface SearchSync {
  /**
   * Keys to index now, in key order, at most one batch.
   */
  add: string[];
  /**
   * The key the next window starts after; `None` wraps to the start.
   */
  next_after?: string | null;
  /**
   * Keys whose rows to delete (a changed one is also in `add`).
   */
  remove: string[];
}
