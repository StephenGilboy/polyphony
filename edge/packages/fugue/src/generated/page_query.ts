// Generated from crates/fugue-wasm/schema/page_query.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What to fetch for the next page: phase one's answer, and what phase two
 * gets back to compare.
 */
export interface PageQuery {
  /**
   * The page size: fetch at most one more than this.
   */
  limit: number;
  range: SeqRangeWire;
  /**
   * Whether the cursor was refused or absent and this is the first page.
   */
  restarted: boolean;
}
/**
 * The seqs to fetch: above `above` and, if set, below `below`.
 */
export interface SeqRangeWire {
  /**
   * Fetch seqs greater than this.
   */
  above: number;
  /**
   * Fetch seqs less than this, if set.
   */
  below?: number | null;
}
