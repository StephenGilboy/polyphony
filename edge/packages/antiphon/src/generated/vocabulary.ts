// Generated from crates/antiphon-core/schema/vocabulary.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One question on an Intake form.
 */
export type Field = {
  /**
   * One line of help text.
   */
  help?: string | null;
  /**
   * The Field's id: what an answer names.
   */
  id: string;
  /**
   * What the visitor sees.
   */
  label: string;
  /**
   * Whether a Message needs an answer.
   */
  required: boolean;
} & Field1;
export type Field1 =
  | {
      kind: "short_text";
      /**
       * The most characters.
       */
      max: number;
    }
  | {
      kind: "long_text";
      /**
       * The most characters.
       */
      max: number;
    }
  | {
      kind: "whole_number";
      /**
       * The highest value.
       */
      max: number;
      /**
       * The lowest value.
       */
      min: number;
    }
  | {
      kind: "money_range";
      /**
       * The highest amount.
       */
      max: number;
      /**
       * The lowest amount.
       */
      min: number;
    }
  | {
      kind: "date";
    }
  | {
      kind: "choice";
      /**
       * The options.
       */
      options: ChoiceOption[];
    }
  | {
      kind: "choices";
      /**
       * The most options one answer may pick.
       */
      max_picks: number;
      /**
       * The options.
       */
      options: ChoiceOption[];
    }
  | {
      kind: "link";
    }
  | {
      kind: "yes_no";
    };
/**
 * The Intake form.
 */
export type IntakeForm = Field[];
/**
 * One Fit hint.
 */
export type FitHint = {
  /**
   * The Field it reads, on the same Category's form.
   */
  field: string;
  /**
   * The Priority a met hint suggests, if any.
   */
  suggest?: SuggestedPriority | null;
  /**
   * The Tag a met hint adds.
   */
  tag: string;
} & FitHint1;
/**
 * A Priority a suggestion, a Fit hint or a Category's default may name: Low
 * to Urgent. Spam is never suggested; it comes only from the spam flag, a
 * Blocked sender or the Owner's Correction.
 */
export type SuggestedPriority = "low" | "normal" | "high" | "urgent";
export type FitHint1 =
  | {
      /**
       * The threshold.
       */
      value: number;
      when: "number_at_least";
    }
  | {
      /**
       * The threshold.
       */
      value: number;
      when: "number_at_most";
    }
  | {
      /**
       * The currency it applies to.
       */
      currency: "AUD" | "CAD" | "CHF" | "DKK" | "EUR" | "GBP" | "JPY" | "NOK" | "NZD" | "SEK" | "USD";
      /**
       * The threshold.
       */
      value: number;
      when: "money_from_at_least";
    }
  | {
      /**
       * The currency it applies to.
       */
      currency: "AUD" | "CAD" | "CHF" | "DKK" | "EUR" | "GBP" | "JPY" | "NOK" | "NZD" | "SEK" | "USD";
      /**
       * The threshold.
       */
      value: number;
      when: "money_to_at_most";
    }
  | {
      /**
       * The options that meet it.
       */
      options: OptionId[];
      when: "choice_in";
    }
  | {
      /**
       * The option that meets it.
       */
      option: string;
      when: "choices_contains";
    }
  | {
      /**
       * The answer that meets it.
       */
      value: boolean;
      when: "yes_is";
    }
  | {
      /**
       * The days.
       */
      days: number;
      when: "date_at_least_days_away";
    };
export type OptionId = string;

/**
 * The Owner's Categories and Tags. Obtained only from
 * [`check_vocabulary`].
 */
export interface Vocabulary {
  /**
   * The Categories, in the Owner's order.
   */
  categories: Category[];
  /**
   * The Tags, in the Owner's order.
   */
  tags: Tag[];
}
/**
 * One Category.
 */
export interface Category {
  /**
   * The Owner's sentence returned with the Acknowledgement.
   */
  closing: string;
  /**
   * The Priority the model is shown as this Category's default (D-98).
   * Never part of the Priority in effect.
   */
  default_suggestion: "low" | "normal" | "high" | "urgent";
  form: IntakeForm;
  /**
   * The Fit hints. Never shown to a visitor or a model.
   */
  hints: FitHint[];
  /**
   * The Category's id.
   */
  id: string;
  /**
   * What the visitor sees, and what an Owner email's subject names.
   */
  label: string;
}
/**
 * One option of a choice or several-choices Field.
 */
export interface ChoiceOption {
  /**
   * The option's id: what an answer names.
   */
  id: string;
  /**
   * What the visitor sees.
   */
  label: string;
}
/**
 * One Tag.
 */
export interface Tag {
  /**
   * The Tag's id.
   */
  id: string;
  /**
   * What the Owner sees.
   */
  label: string;
}
