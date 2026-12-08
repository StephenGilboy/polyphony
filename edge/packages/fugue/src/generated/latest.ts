// Generated from crates/fugue-core/schema/latest.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A public answer: its `body` and the frame's `licence`, `about` and
 * `source`, as fixed fields (D-103, D-104, D-119). Only
 * [`PublicAnswer::new`] makes one, and it needs a [`PublicFrame`], which only
 * [`check_config`](crate::check_config) makes.
 */
export interface LatestAnswer {
  /**
   * The `about` sentence.
   */
  about: string;
  body: LatestPage;
  licence: Licence;
  /**
   * Where the code that serves this is.
   */
  source: string;
}
/**
 * The answer's body.
 */
export interface LatestPage {
  /**
   * The cursor to send next time.
   */
  cursor: string;
  /**
   * The items, newest first.
   */
  items: LatestItem[];
}
/**
 * One item of the latest page.
 */
export interface LatestItem {
  /**
   * When it entered the Feed.
   */
  feed_at: string;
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
}
/**
 * The content licence.
 */
export interface Licence {
  /**
   * The licence's name.
   */
  name: string;
  /**
   * The notice a reader sees, for example what needs permission.
   */
  notice: string;
  /**
   * The licence-request pointer: how to ask for other terms, through
   * Antiphon; never an email address (D-103).
   */
  requests: string;
  /**
   * Where its text is.
   */
  url: string;
}
