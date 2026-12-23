// Generated from crates/antiphon-wasm/schema/triage_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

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
 * What `triage` answers: the record's own Triage result (an Untriaged one
 * without problems, so no model text), its Decision, and the record's
 * bytes to store as given.
 */
export interface TriageAnswer {
  decision: Decision;
  /**
   * The Stored triage record's canonical bytes (UTF-8 JSON text).
   */
  stored_triage: string;
  /**
   * The Triage result as stored.
   */
  triage:
    | {
        state: "suggested";
        suggestion: Suggestion;
      }
    | {
        /**
         * What the suggestion broke, for the Owner's eyes only.
         */
        problems: ContactError[];
        state: "untriaged";
        /**
         * Why.
         */
        why: "not_run" | "spam_suggested" | "schema_miss";
      };
}
/**
 * The Decision: the Priority in effect, cap, Tags and reasons. For
 * display and filtering only; nothing reads it back into a rule.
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
 * The suggestion.
 */
export interface Suggestion {
  /**
   * The model's Category.
   */
  category: string;
  /**
   * The model's suggested Priority.
   */
  priority: "low" | "normal" | "high" | "urgent";
  /**
   * Whether the model thinks it is spam or abuse.
   */
  spam: boolean;
  /**
   * The model's one-line summary. Machine output from a stranger's text.
   */
  summary: string;
  /**
   * The model's Tags, sorted, each once.
   */
  tags: TagId[];
}
/**
 * One problem with an input: where it is (`path`), which rule it breaks
 * (`rule`) and, for most scalar values, the first [`MAX_SAMPLE_CHARS`]
 * characters of the offending value (`sample`).
 *
 * A sample is escaped to printable ASCII (`\"`, `\\` and `\uXXXX` for
 * everything else), so a newline, a bidi override or a terminal escape in the
 * input can't reach a log or a model as itself. There is no sample for
 * structure problems, for the opaque ids (a SubjectId,
 * a chat session, a requestState's nonce) or for a reply contact.
 */
export interface ContactError {
  /**
   * Where the problem is, as a JSON path from `$`, e.g.
   * `$.categories[2].form[0].max`. Keys that aren't ids are written
   * `["…"]`, escaped and cut to 64 characters.
   */
  path: string;
  /**
   * The rule that was broken.
   */
  rule:
    | "too_large"
    | "too_deep"
    | "malformed_json"
    | "duplicate_key"
    | "reserved_key"
    | "unknown_field"
    | "missing_field"
    | "wrong_type"
    | "not_an_integer"
    | "out_of_range"
    | "too_many"
    | "too_long"
    | "empty"
    | "refused_character"
    | "invalid_id"
    | "reserved_id"
    | "invalid_link"
    | "invalid_reply_contact"
    | "invalid_date"
    | "duplicate_id"
    | "contains_link"
    | "email_address"
    | "unknown_category"
    | "unknown_tag"
    | "unknown_option"
    | "hint_kind_mismatch"
    | "min_above_max"
    | "release_above_flood"
    | "spam_is_not_a_suggested_priority"
    | "unwritable"
    | "too_many_problems"
    | "not_canonical"
    | "other_message"
    | "other_sender"
    | "nothing_to_change";
  /**
   * The first characters of the offending value, escaped.
   */
  sample?: string | null;
}
