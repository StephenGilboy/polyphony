// Generated from crates/antiphon-core/schema/notify_config.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The Owner's notification config. Every value comes from config (D-06);
 * none is a constant in code. Obtained only from [`check_notify_config`].
 */
export interface NotifyConfig {
  /**
   * The minute of the UTC day the Digest goes out, 0 to 1439.
   */
  digest_minute: number;
  /**
   * Flood mode turns off when arrivals in the window are below this.
   */
  flood_off: number;
  /**
   * Flood mode turns on when arrivals in the window are above this.
   */
  flood_on: number;
  /**
   * The most immediate Urgent emails per day. 0: every Urgent Message
   * joins the Digest.
   */
  urgent_daily_cap: number;
}
