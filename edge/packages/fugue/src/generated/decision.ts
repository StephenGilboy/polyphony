// Generated from crates/fugue-core/schema/decision.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The sorter's summary for the Owner: one line, no markup, links and email
 * addresses replaced with markers, at most `MAX_SUMMARY_CHARS`.
 */
export type SorterSummary = string;

/**
 * A Disposition and why.
 */
export interface Decision {
  /**
   * The Disposition.
   */
  disposition: "dropped" | "held" | "collected";
  /**
   * Whether the shell mutes the sender now (by sender key).
   */
  mute: boolean;
  /**
   * Why.
   */
  reason:
    | "muted"
    | "mute_threshold"
    | "flood"
    | "moderation_cap"
    | "schema_miss"
    | "drop_set_code"
    | "self_harm"
    | "spam"
    | "harassment_dropped"
    | "other_unsafe"
    | "harassment_held"
    | "constructive"
    | "not_clearly";
  /**
   * The sorter's summary, when it ran and was in schema.
   */
  summary?: SorterSummary | null;
}
