// Generated from crates/antiphon-core/schema/owner_view.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type TagId = string;
export type OptionId = string;
/**
 * How the sender asks to be answered: an email address or an `https` link
 * they chose to share. Unverified; Antiphon never sends to it (D-95). Never
 * printed by `Debug`, never echoed in an error.
 */
export type ReplyContact =
  | {
      email: EmailAddress;
    }
  | {
      link: Link;
    };
export type EmailAddress = string;
export type Link = string;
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
/**
 * A Priority a suggestion, a Fit hint or a Category's default may name: Low
 * to Urgent. Spam is never suggested; it comes only from the spam flag, a
 * Blocked sender or the Owner's Correction.
 */
export type SuggestedPriority = "low" | "normal" | "high" | "urgent";

/**
 * One Message in full, for the Owner.
 */
export interface OwnerView {
  /**
   * Whether they confirmed the Message in their own client.
   */
  confirmation: "confirmed" | "unconfirmed";
  in_effect: InEffect;
  sender_words: SenderWords;
  /**
   * What Triage recorded, when it has run.
   */
  triage?: TriageView | null;
  /**
   * Whether the sender signed in; a chat visitor didn't.
   */
  verified: boolean;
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
 * Everything the sender typed or answered.
 */
export interface SenderWords {
  /**
   * Their Answers, in the form's order.
   */
  answers: LabelledAnswer[];
  /**
   * How they'd like a reply. Unverified.
   */
  reply_to?: ReplyContact | null;
  /**
   * What they want, as written.
   */
  request: string;
  stated: StatedSender;
}
/**
 * One Answer with the words it was asked in.
 */
export interface LabelledAnswer {
  /**
   * What the sender answered.
   */
  answer:
    | {
        kind: "short_text";
        /**
         * The text, as written.
         */
        value: string;
      }
    | {
        kind: "long_text";
        /**
         * The text, as written.
         */
        value: string;
      }
    | {
        kind: "whole_number";
        /**
         * The number.
         */
        value: number;
      }
    | {
        /**
         * The currency.
         */
        currency: "AUD" | "CAD" | "CHF" | "DKK" | "EUR" | "GBP" | "JPY" | "NOK" | "NZD" | "SEK" | "USD";
        /**
         * The lower amount.
         */
        from: number;
        kind: "money_range";
        /**
         * The upper amount, at least `from`.
         */
        to: number;
      }
    | {
        kind: "date";
        /**
         * The date, `YYYY-MM-DD`.
         */
        value: string;
      }
    | {
        kind: "choice";
        /**
         * The option's id.
         */
        value: string;
      }
    | {
        kind: "choices";
        /**
         * The options' ids.
         */
        value: OptionId[];
      }
    | {
        kind: "link";
        /**
         * The link.
         */
        value: string;
      }
    | {
        kind: "yes_no";
        /**
         * The answer.
         */
        value: boolean;
      };
  /**
   * The Field's id.
   */
  field: string;
  /**
   * The Field's label. Absent when the Vocabulary given doesn't have the
   * form this was answered on.
   */
  label?: string | null;
  /**
   * The labels of the options they picked.
   */
  picked: string[];
}
/**
 * Who they say they are.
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
 * What Triage recorded for a Message.
 */
export interface TriageView {
  decision: Decision;
  fit_hints: HintResult;
  /**
   * The one line, defanged. A model wrote it from a stranger's text and
   * may repeat their words.
   */
  machine_summary?: string | null;
}
/**
 * The Decision: Priority, cap, Tags and reasons, before any Correction.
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
/**
 * What the met Fit hints added.
 */
export interface HintResult {
  /**
   * The highest level a met hint suggests.
   */
  suggest?: SuggestedPriority | null;
  /**
   * The met hints' Tags, sorted, each once.
   */
  tags: TagId[];
}
