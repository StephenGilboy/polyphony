// Generated from crates/fugue-wasm/schema/retention_facts_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The facts about one stored Response.
 */
export interface RetentionFactsWire {
  /**
   * The day it arrived (days since 1970-01-01).
   */
  arrived: number;
  /**
   * Its Disposition: `dropped`, `held` or `collected`.
   */
  disposition: string;
  /**
   * Whether it is featured now.
   */
  featured: boolean;
  /**
   * The day the Owner handled it, if they did.
   */
  handled?: number | null;
}
