// Generated from crates/antiphon-core/schema/decision.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type CategoryId = string;
/**
 * One step that set or changed the Priority in effect.
 */
export type Reason =
  | {
      step: "untriaged";
      /**
       * Why.
       */
      why: "not_run" | "spam_suggested" | "schema_miss";
    }
  | {
      step: "raised_by_fit_hint";
      /**
       * To this level.
       */
      to: "spam" | "low" | "normal" | "high" | "urgent";
    }
  | {
      cap: Cap1;
      step: "capped";
    }
  | {
      step: "spam_flag";
    };
export type TagId = string;

/**
 * The Priority in effect, with the cap, the Tags and why.
 */
export interface Decision {
  cap: Cap;
  /**
   * The Category the visitor chose: the one recorded, whose form the
   * Answers were checked against and whose Fit hints applied.
   */
  category: string;
  /**
   * The model's Category, when it differs from the visitor's.
   */
  model_category?: CategoryId | null;
  /**
   * The Priority in effect.
   */
  priority: "spam" | "low" | "normal" | "high" | "urgent";
  /**
   * Each step that changed the Priority, in order.
   */
  reasons: Reason[];
  /**
   * The suggestion's Tags and the met Fit hints' Tags, sorted, each once.
   */
  tags: TagId[];
}
/**
 * The cap that held.
 */
export interface Cap {
  /**
   * The fact that set it.
   */
  by: "known_sender" | "recognised_sender" | "first_time_sender" | "chat_sender" | "blocked_sender";
  /**
   * The highest Priority.
   */
  priority: "spam" | "low" | "normal" | "high" | "urgent";
}
/**
 * The cap.
 */
export interface Cap1 {
  /**
   * The fact that set it.
   */
  by: "known_sender" | "recognised_sender" | "first_time_sender" | "chat_sender" | "blocked_sender";
  /**
   * The highest Priority.
   */
  priority: "spam" | "low" | "normal" | "high" | "urgent";
}
