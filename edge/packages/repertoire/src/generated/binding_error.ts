// Generated from crates/repertoire-wasm/schema/binding_error.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Why the binding refused a call. Adjacently tagged, like the other
 * Motifs' bindings: `{"type": "Refused", "detail": {...}}`, or
 * `{"type": "InvalidEnvironment"}` for a variant that holds nothing.
 * Nothing refused is in any variant: `Refused` carries the core's paths
 * and rules, which never hold a sample, and `UseKnownLabel` only a label
 * that is known already.
 */
export type BindingError =
  | {
      detail: {
        /**
         * Which argument, e.g. `config`.
         */
        argument: string;
        /**
         * The core's problems.
         */
        problems: RepertoireError[];
      };
      type: "Refused";
    }
  | {
      detail: {
        /**
         * Which argument.
         */
        argument: string;
        /**
         * Which element of a stored list, counted from 0.
         */
        index?: number | null;
      };
      type: "StoredInvalid";
    }
  | {
      type: "InvalidViewer";
    }
  | {
      type: "InvalidOwner";
    }
  | {
      type: "InvalidSubject";
    }
  | {
      type: "InvalidDate";
    }
  | {
      type: "InvalidRandom";
    }
  | {
      type: "InvalidEnvironment";
    }
  | {
      detail: {
        /**
         * Which argument.
         */
        argument: string;
      };
      type: "InvalidWire";
    }
  | {
      type: "UnknownEntry";
    }
  | {
      type: "AlreadyWithdrawn";
    }
  | {
      detail: {
        /**
         * Which argument.
         */
        argument: string;
      };
      type: "TooLarge";
    }
  | {
      detail: {
        /**
         * The spelling to use.
         */
        known: string;
      };
      type: "UseKnownLabel";
    }
  | {
      type: "Internal";
    };

/**
 * One problem with an input: where it is and which rule it breaks.
 */
export interface RepertoireError {
  /**
   * Where the problem is, as a JSON path from `$`, e.g.
   * `$.evidence[1].link`. A key this crate doesn't know is written by its
   * position in its object, `#3` (counted from 0), never by name.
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
    | "reserved_key"
    | "duplicate_key"
    | "refused_character"
    | "unknown_field"
    | "missing_field"
    | "wrong_type"
    | "too_many"
    | "too_many_problems"
    | "empty"
    | "too_long"
    | "too_few"
    | "raw_html"
    | "code_block"
    | "inline_code"
    | "unclosed_code"
    | "markdown_link"
    | "markdown_block"
    | "invalid_id"
    | "not_a_slug"
    | "not_a_host"
    | "label_shape"
    | "duplicate_entry"
    | "synthetic_in_deployed"
    | "invalid_audience"
    | "invalid_date"
    | "invalid_link"
    | "site_shape"
    | "one_of"
    | "hash_mismatch"
    | "security_unconfirmed"
    | "source_unconfirmed"
    | "site_unconfirmed"
    | "use_known_label"
    | "link_outside_evidence"
    | "encoded_run"
    | "role_marker"
    | "chat_template"
    | "instruction_phrase"
    | "persona_switch"
    | "tool_call_shape"
    | "tool_name"
    | "email_address"
    | "phone_number"
    | "ip_address"
    | "uuid"
    | "hex_id"
    | "credential_shape"
    | "long_opaque_run"
    | "private_term"
    | "not_canonical"
    | "already_withdrawn"
    | "audience_not_offered"
    | "audience_not_yours"
    | "handed_in_by_agent"
    | "out_of_range";
}
