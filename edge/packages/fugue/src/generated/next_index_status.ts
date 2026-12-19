// Generated from crates/fugue-wasm/schema/next_index_status.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What the core decided for a publish or an unpublish.
 */
export interface NextIndexStatus {
  /**
   * The next index's generation; when unchanged, the current one.
   */
  generation: number;
  /**
   * True when the version is already listed: nothing is written.
   */
  unchanged: boolean;
}
