// Generated from crates/fugue-wasm/schema/flood_step.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What one flood step decided.
 */
export interface FloodStep {
  /**
   * Whether to send the alert now: at most one per flood.
   */
  alert: boolean;
  state: FloodState;
}
/**
 * The new state.
 */
export interface FloodState {
  /**
   * Whether this flood's alert was sent.
   */
  alert_sent: boolean;
  /**
   * Whether flood mode is on.
   */
  on: boolean;
}
