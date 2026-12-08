// Generated from crates/fugue-wasm/schema/facts_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The facts the shell counts before the models run.
 */
export interface FactsWire {
  /**
   * The sender's Dropped Responses in the drop-count window, this one not
   * counted.
   */
  drops_in_window: number;
  flood: FloodStateWire;
  /**
   * Moderation model calls made today, across everyone.
   */
  model_calls_today: number;
  /**
   * Whether the sender (by sender key) is muted.
   */
  muted: boolean;
}
/**
 * Flood mode's state after this arrival's step.
 */
export interface FloodStateWire {
  /**
   * Whether this flood's alert was sent.
   */
  alert_sent: boolean;
  /**
   * Whether flood mode is on.
   */
  on: boolean;
}
