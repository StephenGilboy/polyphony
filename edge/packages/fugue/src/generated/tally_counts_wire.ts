// Generated from crates/fugue-wasm/schema/tally_counts_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The two sides of a tally the shell counted: verified and web, never mixed.
 */
export interface TallyCountsWire {
  /**
   * Verified senders' counts.
   */
  verified: {
    [k: string]: number;
  };
  /**
   * Chat and web visitors' counts.
   */
  web: {
    [k: string]: number;
  };
}
