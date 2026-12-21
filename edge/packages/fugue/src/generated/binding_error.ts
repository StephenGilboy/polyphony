// Generated from crates/fugue-wasm/schema/binding_error.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Why the binding refused a call. Adjacently tagged, like Counterpoint's
 * errors: `{"type": "Refused", "detail": {"problems": [...]}}`, or
 * `{"type": "QueryMismatch"}` for a variant that holds nothing.
 *
 * A path here names the entry point's argument (`counts`, `logged[2]`) or
 * a field of it (`call.sender.subject`). It never holds any part of the input,
 * and nothing from serde's own message is kept, since serde messages echo
 * values (D-118).
 */
export type BindingError =
  | {
      detail: {
        /**
         * The core's problems.
         */
        problems: FugueError[];
      };
      type: "Refused";
    }
  | {
      detail: {
        /**
         * Where.
         */
        path: string;
      };
      type: "WireShape";
    }
  | {
      detail: {
        /**
         * Which argument.
         */
        path: string;
      };
      type: "TooLarge";
    }
  | {
      type: "QueryMismatch";
    }
  | {
      type: "GateMismatch";
    }
  | {
      type: "SameKeyBytes";
    };

/**
 * One problem with an input: where it is (`path`), which rule it breaks
 * (`rule`) and, for most scalar values, the first [`MAX_SAMPLE_CHARS`]
 * characters of the offending value (`sample`).
 *
 * A sample is escaped to printable ASCII (`\"`, `\\` and `\uXXXX` for
 * everything else), so a newline, a bidi override or a terminal escape in the
 * input can't reach a log or a model as itself. There is no sample for
 * structure problems.
 */
export interface FugueError {
  /**
   * For a refusal a reader sees: a fixed sentence saying what to change.
   * Never holds any part of the input.
   */
  hint?: string | null;
  /**
   * Where the problem is, as a JSON path from `$`, e.g.
   * `$.blocks[2].choices[0].label`. Keys that aren't ids are written
   * `["…"]`, escaped and cut to 64 characters.
   */
  path: string;
  /**
   * The rule that was broken.
   */
  rule:
    | "too_large"
    | "invalid_utf8"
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
    | "too_few"
    | "too_long"
    | "empty"
    | "refused_character"
    | "invalid_id"
    | "invalid_timestamp"
    | "invalid_hash"
    | "invalid_link"
    | "duplicate_id"
    | "duplicate_label"
    | "email_address"
    | "phone_number"
    | "raw_html"
    | "script_link"
    | "block_quote"
    | "code_fence"
    | "indented_code"
    | "thematic_break"
    | "setext_heading"
    | "reference_definition"
    | "footnote"
    | "heading_level"
    | "nested_list"
    | "ambiguous_emphasis"
    | "unclosed_emphasis"
    | "unclosed_link"
    | "link_title"
    | "image_not_supported"
    | "code_span_backtick"
    | "updated_before_published"
    | "note_one_text_block"
    | "wrong_environment"
    | "not_listed"
    | "replaces_stale"
    | "hash_mismatch"
    | "slug_mismatch"
    | "revision_mismatch"
    | "heading_skipped"
    | "vague_link_text"
    | "legacy_entity"
    | "link_in_name"
    | "impersonates_protected_name"
    | "other_post"
    | "unknown_prompt"
    | "unknown_reaction"
    | "unknown_poll"
    | "unknown_choice"
    | "sender_mismatch"
    | "confirmation_mismatch"
    | "dropped"
    | "no_consent"
    | "consent_unconfirmed"
    | "nothing_left"
    | "drop_floor_missing"
    | "self_harm_in_drop_set"
    | "no_protected_names"
    | "protected_name_too_short"
    | "flood_thresholds_crossed"
    | "collect_above_drop"
    | "feed_revision_ahead"
    | "feed_time_mismatch"
    | "revision_went_back"
    | "generation_exhausted"
    | "stale_index"
    | "index_went_back"
    | "feed_tail_after_now"
    | "duplicate_candidate"
    | "feed_unsorted"
    | "feed_out_of_range"
    | "counts_mismatch"
    | "malformed_envelope"
    | "unknown_key"
    | "bad_signature"
    | "weak_key"
    | "missing_version"
    | "sync_out_of_order"
    | "too_many_problems"
    | "credential_shape"
    | "long_opaque_run"
    | "run_credential"
    | "date_in_future"
    | "synthetic_slug"
    | "not_canonical"
    | "interactive_on_page"
    | "unknown_panel_kind"
    | "panel_source";
  /**
   * The first characters of the offending value, escaped.
   */
  sample?: string | null;
}
