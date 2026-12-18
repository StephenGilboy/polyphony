// Generated from crates/antiphon-core/schema/notification_plan.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The notification plan for one Message.
 */
export interface NotificationPlan {
  /**
   * What to do.
   */
  kind:
    | {
        kind: "immediate";
      }
    | {
        /**
         * When the Digest goes out.
         */
        at: number;
        kind: "digest";
      }
    | {
        kind: "inbox_only";
      }
    | {
        kind: "nothing";
      };
  /**
   * Why.
   */
  reason: "already_notified" | "spam" | "low" | "normal" | "immediate" | "flood_mode" | "urgent_daily_cap";
}
