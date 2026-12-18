// Generated from crates/antiphon-wasm/schema/notify_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What `notify` answers: the plan, and the email only when it is
 * Immediate.
 */
export interface NotifyAnswer {
  /**
   * The Owner's email, for an Immediate plan only.
   */
  email?: OwnerEmail | null;
  plan: Plan;
}
/**
 * A plain-text email to the Owner.
 */
export interface OwnerEmail {
  /**
   * Plain text, defanged, capped.
   */
  body: string;
  /**
   * Fixed wording, the Priority and the Category label only.
   */
  subject: string;
}
/**
 * The notification plan.
 */
export interface Plan {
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
