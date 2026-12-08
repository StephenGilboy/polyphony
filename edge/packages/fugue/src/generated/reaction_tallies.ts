// Generated from crates/fugue-wasm/schema/reaction_tallies.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Counts by value, for verified senders and for web (chat) senders apart.
 */
export interface ReactionTallies {
  /**
   * From verified Subjects.
   */
  verified: {
    [k: string]: number;
  };
  /**
   * From chat and web visitors.
   */
  web: {
    [k: string]: number;
  };
}
