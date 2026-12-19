// Antiphon's fixed words (ANT-0003): every sentence the Worker says that
// antiphon-core doesn't. Pure. None of it addresses a model (B6), and none
// of it repeats what the sender typed: a refusal names a Field by its
// label and says what is accepted (D-123), from antiphon-core's path and
// rule, never its sample (D-99, FU-098).
//
// The shapes below are the parts of @polyphony/antiphon's answers this file
// reads, written out because domain code imports no WASM package (D-30,
// edge-lint); the shell passes the package's values, which fit them.

/** One problem antiphon-core found: where, and which rule (its sample is never read). */
export type Problem = { readonly path: string; readonly rule: string };

type Option = { readonly label: string };
/** One Field of an Intake form, as antiphon-core answers it. */
export type Field = { readonly id: string; readonly label: string } & (
  | { readonly kind: "short_text" | "long_text"; readonly max: number }
  | { readonly kind: "whole_number" | "money_range"; readonly min: number; readonly max: number }
  | { readonly kind: "date" | "link" | "yes_no" }
  | { readonly kind: "choice"; readonly options: readonly Option[] }
  | { readonly kind: "choices"; readonly max_picks: number; readonly options: readonly Option[] }
);
/** An Intake form's Fields. */
export type Form = { readonly fields: readonly Field[] };

/** No Vocabulary yet (D-104): intake and send answer this, and nothing is stored. */
export const NOT_TAKING_MESSAGES = "This switchboard is not taking Messages yet. Nothing was stored.";

/**
 * Every send limit's one refusal (D-97, drift 3): the burst, hourly, daily
 * and global daily limits, and limits not configured, all answer this, so
 * it never says which.
 */
export const LIMIT_REFUSAL = "This switchboard can't take your Message right now. Nothing was stored. Try again later.";

// The Message's own keys, as a person reads them.
const MESSAGE_LABELS: Readonly<Record<string, string>> = {
  category: "Category",
  request: "What you want",
  name: "Your name",
  organisation: "Organisation",
  role: "Role",
  reply_to: "How to reply",
};

const MONEY_PARTS: Readonly<Record<string, string>> = { from: "from", to: "to", currency: "currency" };

/** What a Field accepts, in words. */
function accepted(field: Field): string {
  switch (field.kind) {
    case "short_text":
    case "long_text":
      return `text of at most ${field.max} characters`;
    case "whole_number":
      return `a whole number from ${field.min} to ${field.max}`;
    case "money_range":
      return `an amount from ${field.min} to ${field.max}, as from, to and currency`;
    case "date":
      return "a date as YYYY-MM-DD";
    case "choice":
      return `one of: ${field.options.map((o) => o.label).join(", ")}`;
    case "choices":
      return `up to ${field.max_picks} of: ${field.options.map((o) => o.label).join(", ")}`;
    case "link":
      return "an https link";
    case "yes_no":
      return "yes or no";
  }
}

// What a Message key accepts; the request and the stated texts' caps are the
// core's, so they are said without a number.
const MESSAGE_ACCEPTS: Readonly<Record<string, string>> = {
  category: "one of the Categories antiphon.intake lists",
  request: "plain text",
  name: "one line of plain text",
  organisation: "one line of plain text",
  role: "one line of plain text",
  reply_to: "an email address or an https link",
};

// A rule, as a person reads it. Unlisted rules read "is not accepted".
const RULE_WORDS: Readonly<Record<string, string>> = {
  missing_field: "is missing",
  unknown_field: "is not a question on this form",
  wrong_type: "has the wrong kind of value",
  not_an_integer: "is not a whole number",
  out_of_range: "is out of range",
  too_many: "has too many picks",
  too_long: "is too long",
  empty: "is empty",
  refused_character: "holds a character that is not accepted",
  invalid_link: "is not an https link",
  invalid_reply_contact: "is neither an email address nor an https link",
  invalid_date: "is not a real date",
  unknown_category: "is not one of the Categories",
  unknown_option: "is not one of the options",
  min_above_max: "has its lowest amount above its highest",
};

/** The Field or Message key a problem's path names: `$.<key>` or `$.<id>.<part>`. */
function keyOf(path: string): { key: string; part: string | undefined } | undefined {
  const m = /^\$\.([a-z][a-z0-9_]*)(?:\.([a-z]+))?/.exec(path);
  return m ? { key: m[1] as string, part: m[2] } : undefined;
}

/**
 * One line per problem: the Field's label (or the Message key's), what is
 * wrong and what is accepted. A key the form doesn't define is named as
 * "An answer" so a sender's own key is never echoed.
 */
export function explainProblems(problems: readonly Problem[], form: Form | undefined): string {
  const lines = problems.map((p) => {
    const k = keyOf(p.path);
    const what = RULE_WORDS[p.rule] ?? "is not accepted";
    if (k === undefined) return `The Message ${what}.`;
    const field = form?.fields.find((f) => f.id === k.key);
    if (field !== undefined) {
      const part = k.part !== undefined && MONEY_PARTS[k.part] ? ` (${MONEY_PARTS[k.part]})` : "";
      return `${field.label}${part} ${what}: give ${accepted(field)}.`;
    }
    const label = MESSAGE_LABELS[k.key];
    if (label !== undefined) return `${label} ${what}: give ${MESSAGE_ACCEPTS[k.key]}.`;
    return `An answer ${RULE_WORDS.unknown_field}: give only the form's Fields.`;
  });
  return ["The Message was not accepted. Nothing was stored.", ...lines].join("\n");
}
