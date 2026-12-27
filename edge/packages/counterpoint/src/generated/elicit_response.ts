// Generated from crates/counterpoint/schema/elicit_response.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One answered value: a boolean, a whole number or text; null stands for any other JSON value, which makes the field Invalid.
 */
export type AnswerValue = boolean | number | string | null;

/**
 * The wire shape of one response, for the exported schema.
 */
export interface ElicitResponse {
  /**
   * What the person did.
   */
  action: "accept" | "decline" | "cancel";
  /**
   * The values sent, by field name.
   */
  content: {
    [k: string]: AnswerValue;
  };
  /**
   * True when the content also held a key that isn't a field name, dropped here.
   */
  other_keys?: boolean;
}
