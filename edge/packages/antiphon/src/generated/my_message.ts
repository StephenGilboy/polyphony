// Generated from crates/antiphon-wasm/schema/my_message.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One checked answer.
 *
 * This interface was referenced by `undefined`'s JSON-Schema definition
 * via the `patternProperty` "^[a-z][a-z0-9_]{0,31}$".
 */
export type AnswerValue =
  | {
      kind: "short_text";
      /**
       * The text, as written.
       */
      value: string;
    }
  | {
      kind: "long_text";
      /**
       * The text, as written.
       */
      value: string;
    }
  | {
      kind: "whole_number";
      /**
       * The number.
       */
      value: number;
    }
  | {
      /**
       * The currency.
       */
      currency: "AUD" | "CAD" | "CHF" | "DKK" | "EUR" | "GBP" | "JPY" | "NOK" | "NZD" | "SEK" | "USD";
      /**
       * The lower amount.
       */
      from: number;
      kind: "money_range";
      /**
       * The upper amount, at least `from`.
       */
      to: number;
    }
  | {
      kind: "date";
      /**
       * The date, `YYYY-MM-DD`.
       */
      value: string;
    }
  | {
      kind: "choice";
      /**
       * The option's id.
       */
      value: string;
    }
  | {
      kind: "choices";
      /**
       * The options' ids.
       */
      value: OptionId[];
    }
  | {
      kind: "link";
      /**
       * The link.
       */
      value: string;
    }
  | {
      kind: "yes_no";
      /**
       * The answer.
       */
      value: boolean;
    };
export type OptionId = string;
/**
 * How the sender asks to be answered: an email address or an `https` link
 * they chose to share. Unverified; Antiphon never sends to it (D-95). Never
 * printed by `Debug`, never echoed in an error.
 */
export type ReplyContact =
  | {
      email: EmailAddress;
    }
  | {
      link: Link;
    };
export type EmailAddress = string;
export type Link = string;

/**
 * What `my_message` answers: the sender's own Message and whether they
 * confirmed it. Never a SubjectId or chat session.
 */
export interface MyMessage {
  /**
   * Whether they confirmed it.
   */
  confirmation: "confirmed" | "unconfirmed";
  message: Message;
}
/**
 * The Message as sent.
 */
export interface Message {
  answers: Answers;
  /**
   * The Category the visitor chose.
   */
  category: string;
  name: Stated;
  /**
   * Their stated organisation.
   */
  organisation?: Stated1 | null;
  /**
   * How they'd like a reply. Unverified.
   */
  reply_to?: ReplyContact | null;
  /**
   * What the sender wants, kept exactly as written.
   */
  request: string;
  /**
   * Their stated role.
   */
  role?: Stated1 | null;
}
/**
 * The Answers to the Category's Intake form.
 */
export interface Answers {
  /**
   * The revision of the form the values were checked against.
   */
  form_revision: string;
  /**
   * The values, by Field id.
   */
  values: {
    [k: string]: AnswerValue;
  };
}
/**
 * Who they say they are.
 */
export interface Stated {
  stated: string;
}
/**
 * A value the sender typed about themselves (name, organisation, role).
 * Always shown labelled as stated, never as fact: there is no accessor that
 * returns it as anything but stated.
 */
export interface Stated1 {
  stated: string;
}
