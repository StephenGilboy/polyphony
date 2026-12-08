// Generated from crates/fugue-wasm/schema/counts_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The counts `check_response_limits` reads, by sender key and IP key.
 */
export interface CountsWire {
  /**
   * ... in the last day.
   */
  all_day: number;
  /**
   * This sender's Responses to any Post in the last hour.
   */
  all_hour: number;
  /**
   * ... in the last day (chat senders only).
   */
  ip_day?: number | null;
  /**
   * The hashed IP's Responses in the last hour (chat senders only).
   */
  ip_hour?: number | null;
  /**
   * ... in the last day.
   */
  post_day: number;
  /**
   * This sender's Responses to this Post in the last hour.
   */
  post_hour: number;
}
