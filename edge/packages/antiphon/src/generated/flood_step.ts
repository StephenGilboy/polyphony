// Generated from crates/antiphon-wasm/schema/flood_step.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The one alert to the Owner that a flood began.
 */
export type FloodAlert = null;

/**
 * What one flood step decided.
 */
export interface FloodStep {
  /**
   * The alert to send, at most one per flood.
   */
  alert?: FloodAlert;
  state: FloodState;
}
/**
 * The new state.
 */
export interface FloodState {
  /**
   * Whether this flood's alert was planned. Stays true until flood mode
   * turns off.
   */
  alert_sent: boolean;
  /**
   * Whether flood mode is on.
   */
  on: boolean;
}
