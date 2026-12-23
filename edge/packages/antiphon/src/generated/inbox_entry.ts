// Generated from crates/antiphon-core/schema/inbox_entry.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type TagId = string;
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
      cap: Cap;
      step: "capped";
    }
  | {
      step: "spam_flag";
    };

/**
 * One row of the inbox.
 */
export interface InboxEntry {
  /**
   * Whether they confirmed the Message in their own client.
   */
  confirmation: "confirmed" | "unconfirmed";
  in_effect: InEffect;
  /**
   * Triage's one line, defanged. A model wrote it from a stranger's text
   * and may repeat their words.
   */
  machine_summary?: string | null;
  stated: StatedSender;
  /**
   * Whether the sender signed in; a chat visitor didn't.
   */
  verified: boolean;
  /**
   * Why Triage gave the Priority. Empty when Triage didn't set it, or set
   * it exactly as suggested.
   */
  why: Reason[];
}
/**
 * The Priority, Category and Tags now, and who set each.
 */
export interface InEffect {
  category: Effective2;
  priority: Effective;
  tags: Effective3;
}
/**
 * The Category: the Owner's, else the one the sender chose. Triage only
 * suggests one.
 */
export interface Effective2 {
  /**
   * Who set it.
   */
  by: "owner" | "triage" | "sender" | "default";
  /**
   * The value.
   */
  value: string;
}
/**
 * The Priority: the Owner's, else Triage's, else Normal.
 */
export interface Effective {
  /**
   * Who set it.
   */
  by: "owner" | "triage" | "sender" | "default";
  /**
   * The value.
   */
  value: "spam" | "low" | "normal" | "high" | "urgent";
}
/**
 * The Tags, sorted: the Owner's, else Triage's, else none.
 */
export interface Effective3 {
  /**
   * Who set it.
   */
  by: "owner" | "triage" | "sender" | "default";
  /**
   * The value.
   */
  value: TagId[];
}
/**
 * Who the sender says they are.
 */
export interface StatedSender {
  /**
   * The name they gave.
   */
  name: string;
  /**
   * The organisation they gave.
   */
  organisation?: string | null;
  /**
   * The role they gave.
   */
  role?: string | null;
}
/**
 * The cap.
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
