// What repertoire.import says when it stores nothing (REP-0020). An `ok`
// answer, because Cadence replaces the text of every Motif error with a
// fixed one (CAD-0002), so an error could never tell the Owner what to fix.
// Each refused Proposal is named by its place, and each problem by the
// core's path and rule beside a fixed sentence. The core's problems carry
// no sample, so nothing a Proposal said, and nothing from the Library
// config but the limit that was passed, comes back. Pure, and imports no
// WASM package (the Rule list is a type).
import type { RepertoireError } from "@polyphony/repertoire";
import { type ToolOutcome, okAnswer, outcome, reasonOf } from "./tools.ts";

export type Rule = RepertoireError["rule"];

/** The most problems named for one Proposal. */
export const MAX_NAMED_PER_PROPOSAL = 20;
/** The most problems named in one answer. */
export const MAX_NAMED = 100;

/** For a rule this build has no sentence for. */
export const GENERAL_FIX = "Change this field so that it keeps the rule named here.";

/**
 * What to do about each rule the core can name, in fixed words. The type
 * holds every rule, so one added in Rust doesn't compile here until it has
 * a sentence. A sentence has to be true of every text its rule refuses, not
 * only of the usual one (test/fixes.test.ts).
 */
export const FIXES: Readonly<Record<Rule, string>> = Object.freeze({
  too_large: "Shorten the Proposal; it is over the size limit.",
  invalid_utf8: "Send the Proposal as UTF-8 text.",
  too_deep: "Use the Proposal's own shape; this nests too deep.",
  malformed_json: "Send the Proposal as valid JSON.",
  reserved_key: "Remove this key; its name is reserved. A # in the path is a key's position, counted from 0.",
  duplicate_key: "Give each key once. A # in the path is a key's position, counted from 0.",
  refused_character: "Remove invisible and control characters, and every tab. Only what_happened, what_we_learned and review_note may hold a line break.",
  unknown_field: "Remove this field; a Proposal doesn't have it. A # in the path is a key's position, counted from 0.",
  missing_field: "Add this field; it is required.",
  wrong_type: "Give this field the type it takes. A basis is measured, observed or judgement; a supersedes kind is replaces, narrows or contradicts.",
  too_many: "Use fewer entries here, or fewer words in a new Theme.",
  out_of_range: "Use a number inside the allowed range.",
  not_an_integer: "Use a whole number.",
  too_many_problems: "There are more problems than one answer can list. Fix these and import again.",
  empty: "Write something here; it can't be empty.",
  too_long: "Shorten this text.",
  too_few: "Add at least one entry here.",
  raw_html: "Remove anything shaped like an HTML tag: a < with a letter, /, ! or ? right after it.",
  code_block: "Remove the code block: no line may start with four spaces, also in a nested list, and no text may hold two backticks in a row or ~~~.",
  inline_code: "Remove the backticks; only what_we_learned may hold inline code.",
  unclosed_code: "Close the inline code on the same line.",
  markdown_link: "Remove ]( and ![, which make a Markdown link or image; links go in evidence.",
  markdown_block: "Reword the line: none may start with #, > or |, or with [words]: like a link definition, or hold only dashes or equals signs.",
  invalid_id: "Use the id exactly as it was given: a Lesson's from repertoire.search, a Sketch's from where it was added.",
  not_a_slug: "Use lower-case letters, digits and single hyphens.",
  not_a_host: "Use a plain lower-case host name.",
  not_in_vocabulary: "Use a source_label that the Library's config lists.",
  duplicate_entry: "Remove the repeated entry.",
  synthetic_in_deployed: "Remove synthetic; a test Lesson can't be imported here.",
  invalid_audience: "Use owner or public, or leave audience out.",
  invalid_date: "Use a real month in 2000 or later, as YYYY-MM.",
  invalid_link: "Use a plain https link: a lower-case host name with no user name or port, then only unaccented letters, digits and common link marks. Write a quote or a space as %27 or %20.",
  host_not_allowed: "Link to a site that the Library's config lists, or describe the evidence in words.",
  one_of: "Give each evidence entry either link or described, not both.",
  hash_mismatch: "The text changed after it was shown. Start again.",
  security_unconfirmed: "Confirm the security change when approving.",
  link_outside_evidence: "Remove anything shaped like a link; links go in evidence. In a text, www. and :// count as one, and so does file:, data:, mailto:, tel: or javascript: with no space after the colon.",
  encoded_run: "Remove the long encoded text.",
  role_marker: "Reword the line that starts like a chat role.",
  chat_template: "Remove the text shaped like a chat template.",
  instruction_phrase: "Reword the text that reads like an instruction to a model.",
  persona_switch: "Reword the text that reads like giving a model a new role or new instructions, also when it only reports them.",
  tool_call_shape: "Remove the text shaped like a Tool call.",
  tool_name: "Reword this without a Tool's name or a call.",
  email_address: "Remove the email address, or the text shaped like one.",
  phone_number: "Remove the phone number, or a number shaped like one.",
  ip_address: "Remove the IP address, or the number shaped like one.",
  uuid: "Remove the UUID.",
  hex_id: "Remove the long hex id.",
  credential_shape: "Remove the text shaped like a key or token. If it is real, replace that key.",
  long_opaque_run: "Remove or shorten the long run of letters, digits, hyphens and underscores.",
  private_term: "Reword this without the private term.",
  not_canonical: "Import the Proposal again from its source.",
  already_withdrawn: "Link to a Lesson that isn't withdrawn.",
  audience_not_offered: "Use an Audience that is offered.",
});

/** One problem as the answer names it. */
export type NamedProblem = { readonly path: string; readonly rule: string; readonly fix: string };

/** A Proposal the core refused: its place in the call, from 1, its problems in the core's order, and the log's fixed reason. */
export type RefusedProposal = { readonly proposal: number; readonly problems: readonly NamedProblem[]; readonly reason: string };

/** A core problem in the answer's words. */
function named(problem: unknown): NamedProblem[] {
  const { path, rule } = (problem ?? {}) as { path?: unknown; rule?: unknown };
  if (typeof path !== "string" || typeof rule !== "string") return [];
  return [{ path, rule, fix: Object.hasOwn(FIXES, rule) ? FIXES[rule as Rule] : GENERAL_FIX }];
}

type CoreError = { readonly type: string; readonly detail?: unknown };

/** Proposal `index` (from 0) as the core refused it; undefined when the error isn't a refusal of the Proposal. */
export function refusedProposal(index: number, error: CoreError): RefusedProposal | undefined {
  if (error.type !== "Refused") return undefined;
  const problems = (error.detail as { problems?: unknown } | undefined)?.problems;
  return { proposal: index + 1, problems: Array.isArray(problems) ? problems.flatMap(named) : [], reason: `import:${reasonOf(error)}` };
}

/**
 * The approval form's refusal of one Proposal: the form was made for that
 * Proposal alone, so each path is the whole Proposal, `$`.
 */
export function refusedByForm(index: number, error: CoreError): RefusedProposal | undefined {
  const refused = refusedProposal(index, error);
  return refused && { ...refused, problems: refused.problems.map((p) => ({ ...p, path: "$" })) };
}

function nothingStored(refused: readonly unknown[], note: string, reason: string): ToolOutcome {
  return outcome(okAnswer({ imported: [], refused, note: `Nothing was stored. ${note}` }), reason);
}

/**
 * An import with refused Proposals: every one is named, with at most
 * MAX_NAMED_PER_PROPOSAL of its problems and MAX_NAMED in all, and how many
 * `more` it has. The log gets the first one's reason.
 */
export function importRefused(refused: readonly [RefusedProposal, ...RefusedProposal[]]): ToolOutcome {
  let left = MAX_NAMED;
  const entries = refused.map(({ proposal, problems }) => {
    // The core stops counting at its own limit and says so last: that is
    // shown whenever anything is, and never counted as one `more`.
    const cut = problems.filter((p) => p.rule === "too_many_problems");
    const real = problems.filter((p) => p.rule !== "too_many_problems");
    const room = Math.min(MAX_NAMED_PER_PROPOSAL, left);
    const some = real.slice(0, Math.max(0, room - cut.length));
    const shown = room === 0 ? [] : [...some, ...cut];
    left -= shown.length;
    const more = real.length - some.length;
    return more === 0 ? { proposal, problems: shown } : { proposal, problems: shown, more };
  });
  return nothingStored(entries, "Fix the refused Proposals, then import all of them again.", refused[0].reason);
}

/** An import larger than the config's max_import_batch (D-345): refused whole, nothing read. */
export function batchTooLarge(max: number): ToolOutcome {
  return nothingStored([], `An import takes at most ${max} Proposals. Split it into smaller ones.`, "max_import_batch");
}

/** An import whose guard found it would pass max_open_proposals (D-345): nothing stored. */
export function tooManyOpen(max: number): ToolOutcome {
  return nothingStored([], `It would pass the most open Proposals, ${max}. Approve or decline some first, or import fewer.`, "max_open_proposals");
}
