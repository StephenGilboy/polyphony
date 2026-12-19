// Generated from crates/antiphon-core/schema/policy_config.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The Owner's priority policy config.
 */
export interface PolicyConfig {
  /**
   * The cap for first-time verified senders.
   */
  first_time_cap: "normal" | "high";
}
