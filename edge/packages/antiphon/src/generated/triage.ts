// Generated from crates/antiphon-core/schema/triage.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The result of Triage: a checked suggestion, or Untriaged and why.
 */
export type Triage =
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
export type TagId = string;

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
