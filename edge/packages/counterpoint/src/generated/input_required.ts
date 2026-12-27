// Generated from crates/counterpoint/schema/input_required.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One field of a form: a boolean, an integer, a string with no format, or a titled single choice.
 */
export type FormField =
  | {
      /**
       * The pre-filled value, if any.
       */
      default?: boolean | null;
      /**
       * More words, if any.
       */
      description?: string | null;
      /**
       * What the person sees.
       */
      title: string;
      type: "boolean";
    }
  | {
      /**
       * The pre-filled value, if any.
       */
      default?: number | null;
      /**
       * More words, if any.
       */
      description?: string | null;
      /**
       * The largest value, if any.
       */
      maximum?: number | null;
      /**
       * The smallest value, if any.
       */
      minimum?: number | null;
      /**
       * What the person sees.
       */
      title: string;
      type: "integer";
    }
  | {
      /**
       * The pre-filled text, if any.
       */
      default?: string | null;
      /**
       * More words, if any.
       */
      description?: string | null;
      /**
       * The most characters.
       */
      max_length: number;
      /**
       * The fewest characters, if any.
       */
      min_length?: number | null;
      /**
       * What the person sees.
       */
      title: string;
      type: "string";
    }
  | {
      /**
       * The pre-selected value, if any.
       */
      default?: string | null;
      /**
       * More words, if any.
       */
      description?: string | null;
      /**
       * The options.
       */
      options: ChoiceOption[];
      /**
       * What the person sees.
       */
      title: string;
      type: "choice";
    };

/**
 * A Motif's input-required answer: the forms, by key, and the opaque request state.
 */
export interface InputRequired {
  /**
   * Opaque printable ASCII the client returns unchanged on the retried call.
   */
  request_state: string;
  /**
   * The forms, by key (1 to 4, no key twice).
   */
  requests: {
    [k: string]: FormRequest;
  };
}
/**
 * One form: the message, the fields by name, and the names the person must fill in.
 */
export interface FormRequest {
  /**
   * The fields, by name (no name twice). None asks for a plain yes or no.
   */
  fields: {
    [k: string]: FormField;
  };
  /**
   * What the person reads.
   */
  message: string;
  /**
   * The fields the person must fill in.
   */
  required?: string[];
}
/**
 * One option of a choice field.
 */
export interface ChoiceOption {
  /**
   * The title the person sees.
   */
  title: string;
  /**
   * The value an answer carries: 1 to 32 of a-z, 0-9, _, starting with a letter.
   */
  value: string;
}
