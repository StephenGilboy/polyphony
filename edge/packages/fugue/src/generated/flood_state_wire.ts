// Generated from crates/fugue-wasm/schema/flood_state_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Flood mode's state, as the shell keeps it.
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
