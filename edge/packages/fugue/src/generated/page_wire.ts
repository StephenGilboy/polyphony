// Generated from crates/fugue-wasm/schema/page_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What phase two pages: phase one's query, to compare, and the entries the
 * shell fetched for it (newest first, at most a page and one more).
 */
export interface PageWire {
  expected: PageQueryWire;
  /**
   * The entries fetched for it.
   */
  fetched: FeedEntryWire[];
}
/**
 * Phase one's query.
 */
export interface PageQueryWire {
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
/**
 * A feed log entry as the shell stored it.
 */
export interface FeedEntryWire {
  /**
   * When it entered the Feed, in Unix seconds.
   */
  feed_time: number;
  /**
   * What it is.
   */
  item:
    | {
        /**
         * The feed revision.
         */
        feed_revision: number;
        /**
         * The index generation that produced the entry.
         */
        generation: number;
        kind: "post";
        /**
         * The slug.
         */
        slug: string;
      }
    | {
        /**
         * Its id.
         */
        id: string;
        kind: "note";
      }
    | {
        /**
         * Its id.
         */
        id: string;
        kind: "featured";
      };
  /**
   * Its sequence number.
   */
  seq: number;
}
