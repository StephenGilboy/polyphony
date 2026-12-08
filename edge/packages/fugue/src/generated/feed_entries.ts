// Generated from crates/fugue-wasm/schema/feed_entries.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type FeedEntries = FeedEntry[];

/**
 * One line of the feed log.
 */
export interface FeedEntry {
  /**
   * When it entered the Feed.
   */
  feed_time: number;
  /**
   * What it is.
   */
  item:
    | {
        /**
         * The revision at which it entered.
         */
        feed_revision: number;
        /**
         * The Post index generation that produced this entry.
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
   * Its sequence number; seq order is feed-time order.
   */
  seq: number;
}
