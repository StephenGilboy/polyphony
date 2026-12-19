// Generated from crates/antiphon-wasm/schema/state_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What was already planned for this Message.
 */
export type PlannedWire =
  | {
      kind: "immediate";
    }
  | {
      /**
       * The Digest's minute since the Unix epoch.
       */
      at: number;
      kind: "digest";
    };

/**
 * What the Worker counted for one notification.
 */
export interface StateWire {
  /**
   * What was already planned for this Message, or null.
   */
  already?: PlannedWire | null;
  flood: FloodWire;
  /**
   * Urgent emails sent today.
   */
  urgent_sent_today: number;
}
/**
 * Flood mode now.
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
