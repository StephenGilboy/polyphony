// Generated from crates/counterpoint/schema/panel_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A Panel answer's check as it crosses into a Worker: accepted, with the
 * answer, or refused, with its code.
 */
export type PanelAnswerCheck =
  | {
      accepted: PanelAnswer;
    }
  | {
      refused: PanelAnswerRefusal;
    };
/**
 * Why a Panel's answer was refused: a fixed code, never the answer's text.
 */
export type PanelAnswerRefusal =
  | "reads_nothing"
  | "err_result"
  | "not_one_text"
  | "too_large"
  | "too_deep"
  | "not_json"
  | "repeated_key"
  | "not_object"
  | "unknown_member"
  | "missing_member"
  | "not_found"
  | "body_shape"
  | "items_not_array"
  | "too_many_items"
  | "input_required";

/**
 * An accepted Panel answer: the answer's JSON, with its items array (if the
 * kind has one) cut to the kind's `show` count, and how many items it kept
 * (1 for a single-object answer).
 */
export interface PanelAnswer {
  /**
   * How many items it kept: from 0 to the kind's `show`.
   */
  items: number;
  /**
   * The answer, in the kind's shape.
   */
  value: {
    [k: string]: unknown;
  };
}
