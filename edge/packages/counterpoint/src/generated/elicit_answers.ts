// Generated from crates/counterpoint/schema/elicit_answers.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * An answer checked against its form.
 */
export type Answers =
  | {
      outcome: "accepted";
      /**
       * The values, by field name.
       */
      values: {
        [k: string]: AnswerValue;
      };
    }
  | {
      outcome: "declined";
    }
  | {
      outcome: "cancelled";
    }
  | {
      /**
       * The absent required fields, in name order.
       */
      fields: string[];
      outcome: "missing";
    }
  | {
      /**
       * The fields at fault, in name order.
       */
      fields: string[];
      outcome: "invalid";
    };
/**
 * One answered value: a boolean, a whole number or text; null stands for any other JSON value, which makes the field Invalid.
 */
export type AnswerValue = boolean | number | string | null;
