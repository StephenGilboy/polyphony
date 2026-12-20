// Generated from crates/counterpoint/schema/panel_outcome_input.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * [`panel_outcome`]'s inputs other than the policy, as one value: the
 * shape the WASM export reads.
 */
export interface PanelOutcomeInput {
  /**
   * The Copy's age, if there is a Copy.
   */
  copy?: CopyAge | null;
  /**
   * Whether Lockdown is on, from this request's page read.
   */
  lockdown: boolean;
  /**
   * Where the Panel is shown.
   */
  on: "composed" | "own";
  /**
   * What the page read got.
   */
  read:
    | {
        /**
         * How many items the accepted answer kept.
         */
        items: number;
        type: "answered";
      }
    | {
        type: "refused";
      }
    | {
        type: "opaque";
      }
    | {
        type: "failed";
      }
    | {
        type: "not_read";
      };
  /**
   * The Motif's state, from this request's page read.
   */
  state: "Online" | "Degraded" | "Offline" | "Disabled";
  /**
   * The Viewer's tier.
   */
  tier: "public" | "owner";
}
/**
 * When a Panel's Copy was made, and now, both in Unix seconds.
 */
export interface CopyAge {
  /**
   * When the Copy was made.
   */
  made_at: number;
  /**
   * This request's time.
   */
  now: number;
}
