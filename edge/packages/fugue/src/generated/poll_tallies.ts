// Generated from crates/fugue-wasm/schema/poll_tallies.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Counts by value, for verified senders and for web (chat) senders apart.
 */
export interface PollTallies {
  /**
   * From verified Subjects.
   */
  verified: {
    /**
     * This interface was referenced by `undefined`'s JSON-Schema definition
     * via the `patternProperty` "^[a-z][a-z0-9_]{0,31}$".
     */
    [k: string]: number;
  };
  /**
   * From chat and web visitors.
   */
  web: {
    /**
     * This interface was referenced by `undefined`'s JSON-Schema definition
     * via the `patternProperty` "^[a-z][a-z0-9_]{0,31}$".
     */
    [k: string]: number;
  };
}
