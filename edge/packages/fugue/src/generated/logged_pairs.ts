// Generated from crates/fugue-wasm/schema/logged_pairs.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type LoggedPairs = LoggedWire[];

/**
 * A Post entry already in the feed log.
 */
export interface LoggedWire {
  /**
   * The feed revision it was logged at.
   */
  feed_revision: number;
  /**
   * The slug.
   */
  slug: string;
}
