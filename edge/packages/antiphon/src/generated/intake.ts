// Generated from crates/antiphon-core/schema/intake.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What intake answers.
 */
export type Intake =
  | {
      /**
       * The Categories, in the Owner's order.
       */
      categories: PublicCategory[];
      step: "choose_category";
    }
  | {
      /**
       * The Closing line.
       */
      closing: string;
      form: PublicForm;
      /**
       * The open gaps, in order: request, name, reply contact, then the
       * form's Fields. Empty for a complete Message.
       */
      gaps: Gap[];
      step: "form";
    };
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
 * A Category as a visitor sees it before choosing: id and label only.
 */
export interface PublicCategory {
  /**
   * The Category's id.
   */
  id: string;
  /**
   * The label.
   */
  label: string;
}
/**
 * The form as a visitor sees it.
 */
export interface PublicForm {
  /**
   * The Category's id.
   */
  category: string;
  /**
   * The Closing line.
   */
  closing: string;
  /**
   * The Fields, in order.
   */
  fields: Field[];
  /**
   * The Category's label.
   */
  label: string;
  /**
   * The form's revision.
   */
  revision: string;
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
 * One open gap: a key of the Message still to fill.
 */
export interface Gap {
  /**
   * The Message key: `request`, `name`, `reply_to` or a Field id.
   */
  field: string;
  /**
   * Why it is open.
   */
  kind: "missing" | "not_a_reply_contact";
}
