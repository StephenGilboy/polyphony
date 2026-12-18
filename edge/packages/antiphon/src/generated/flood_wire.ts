// Generated from crates/antiphon-wasm/schema/flood_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Flood mode as the Worker last stored it (`flood_step`'s `state`).
 */
export interface FloodWire {
  /**
   * The flood alert went out for this flood.
   */
  alert_sent: boolean;
  /**
   * Flood mode is on.
   */
  on: boolean;
}
