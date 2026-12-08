// Generated from crates/fugue-wasm/schema/search_hits.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type SearchHits = SearchHitWire[];

/**
 * A row the full-text search matched.
 */
export interface SearchHitWire {
  /**
   * The slug or the Note id.
   */
  key: string;
  /**
   * `post` or `note`.
   */
  kind: string;
  /**
   * The version or body hash it was indexed at.
   */
  version: string;
}
