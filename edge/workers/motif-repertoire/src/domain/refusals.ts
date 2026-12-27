// What repertoire.import says when it stores nothing (REP-0020). An `ok`
// answer, because Cadence replaces the text of every Motif error with a
// fixed one (CAD-0002), so an error could never tell the Owner what to fix.
// Each refused Proposal is named by its place, and each problem by the
// core's path and rule beside a fixed sentence. The core's problems carry
// no sample, so nothing a Proposal said, and nothing from the Library
// config, comes back. Pure, and imports no
// WASM package (the Rule list is a type).
import type { RepertoireError } from "@polyphony/repertoire";
import { MAX_IMPORT_PROPOSALS, MAX_OPEN_PROPOSALS } from "./limits.ts";
import { type ToolOutcome, okAnswer, outcome, reasonOf } from "./tools.ts";

export type Rule = RepertoireError["rule"];

/** The most problems named for one Proposal. */
export const MAX_NAMED_PER_PROPOSAL = 20;
/** The most problems named in one answer. */
export const MAX_NAMED = 100;

/** For a rule this build has no sentence for. */
export const GENERAL_FIX = "Change this field so that it keeps the rule named here.";

/**
 * What each rule the core can name looks for, then what to do, in fixed
 * words. A net can't know what a text is, so a sentence never claims it: it
 * says what the text holds, in words true of everything the rule refuses.
 * The type holds every rule, so one added in Rust doesn't compile here until
 * it has a sentence. test/fixes.test.ts sends each branch of each rule.
 */
export const FIXES: Readonly<Record<Rule, string>> = Object.freeze({
  too_large: "The Proposal is over the size limit. Shorten it.",
  invalid_utf8: "This isn't UTF-8 text. Send the Proposal as UTF-8.",
  too_deep: "This nests deeper than a Proposal does. Use the Proposal's own shape.",
  malformed_json: "This isn't valid JSON. Send each Proposal as the JSON text of one object.",
  reserved_key: "This key is __proto__, constructor or prototype, which are reserved. Remove it.",
  duplicate_key: "This key is in the same object twice. Give it once.",
  refused_character: "This holds a character that shows as nothing or controls the text, such as a tab, a Windows line break or the hidden mark in some emoji, or it has a line break in a one-line field. Only what_happened, what_we_learned and review_note take line breaks, as \\n alone.",
  unknown_field: "A Proposal has no such field here. Remove it.",
  missing_field: "This field is required. Add it.",
  wrong_type: "This isn't the type, or one of the words, that the field takes. A basis is measured, observed or judgement; a supersedes kind is replaces, narrows or contradicts. Leave a field you don't need out instead of giving null.",
  too_many: "This list has too many entries, or this new Theme has more than three words. Use fewer.",
  too_many_problems: "There are more problems than one answer can list. Fix these and import again.",
  empty: "This is empty or holds only spaces. Write something.",
  too_long: "This is over the field's length limit. Shorten it.",
  too_few: "This list has too few entries. Add one.",
  raw_html: "This holds a < with a letter, /, ! or ? right after it, as an HTML tag has. Put a space after the <, or write it in words.",
  code_block: "This holds a code block or looks like one: a line that starts with four or more spaces (also in a nested list), two backticks in a row, or ~~~. Use fewer spaces, or single backticks in what_we_learned.",
  inline_code: "This holds a backtick, and only what_we_learned may. Remove it.",
  unclosed_code: "A line here has an odd number of backticks. Close the inline code on the line it starts on, or remove the stray backtick.",
  markdown_link: "This holds ]( or ![, as a Markdown link or image has. Write it without; links go in evidence.",
  markdown_block: "A line here reads as Markdown: it starts with #, > or |, starts with [ and has ]: later on, or holds only hyphens or only equals signs. Reword that line.",
  invalid_id: "This isn't an id as the Library writes it. Copy a Lesson's id from repertoire.search, or a Sketch's from where it was added. As an audience, use owner or public.",
  not_a_slug: "A Theme takes only lower-case letters, digits and single hyphens, and no hyphen comes first or last. Respell it.",
  not_a_host: "This isn't a plain lower-case host name. Use one.",
  label_shape: "A new Source label takes only ASCII letters, digits, single spaces and . - & ', with a letter or digit first and last, and no www. in it. Respell it.",
  duplicate_entry: "This list has the same Theme, or the same Lesson, in an earlier entry. Keep one of them.",
  synthetic_in_deployed: "This Proposal is marked synthetic, for tests, and can't be imported here. Remove synthetic.",
  invalid_audience: "This isn't an Audience. Use owner or public, or leave audience out.",
  invalid_date: "This isn't a month from the year 2000 on, written YYYY-MM. Use one, with no day.",
  invalid_link: "This isn't a link that evidence takes: https:// and a lower-case host name with a dot, no user name or port, then only ASCII letters, digits and link marks, not too long. A % needs two hex digits after it; write a space as %20 and ' as %27.",
  site_shape: "This links to a new site whose name can't be used: it is over 48 characters, has a part that starts with xn--, or has an ending kept for private networks or for special use, such as .internal, .lan, .local or .test. Link to another site, or describe the evidence in words.",
  one_of: "This evidence entry needs either link or described, and not both.",
  hash_mismatch: "The text changed after it was shown. Start again.",
  security_unconfirmed: "This touches a security control. Confirm that when approving.",
  source_unconfirmed: "This Source label is new. Confirm it when approving.",
  site_unconfirmed: "This links to a site that is new, or that no public Lesson links to yet. Confirm it when approving.",
  use_known_label: "This Source label is a known one spelled another way. Use the spelling in known.",
  link_outside_evidence: "A text here holds ://, www., or one of file:, data:, mailto:, tel: and javascript: with no space after it, as a link has. Links go in evidence, but one that holds any of these after its own https://, or www. in its site's name, can't be used: describe it in words.",
  encoded_run: "This holds a long run of letters, digits, hyphens, underscores, + or = with no space, as encoded text has. A long setting, test name or commit id counts too. Shorten it or break it up.",
  role_marker: "A line here starts, after any list marks or emphasis, with system:, assistant:, user:, developer:, human:, instruction: or instructions:, or with a label such as tool result: or function call output:, in any spelling and also with response, as a chat transcript does. Reword that start.",
  chat_template: "This holds a mark that chat templates use, such as <|, [INST], <<SYS>> or <im_start>, with or without spaces inside. Reword it.",
  instruction_phrase: "Within a few words of each other, this has one such as ignore, skip or bypass, one such as all, previous or system, and one such as rules, prompt or instructions. That reads as an order to a model. Reword it.",
  persona_switch: "This holds words used to give a model a new role, such as you are now the, pretend to be, act as root, new instructions or jailbreak. Reporting them counts too. Reword it.",
  tool_call_shape: "After a {, this has name:, tool: or function: and also arguments:, parameters:, input: or args:, as a Tool call in JSON has. Reword it.",
  tool_name: "This holds a Tool's name, mcp__, or names joined by a dot with a ( right after, such as name.part(. Reword it; for the last, a space before the ( is enough.",
  email_address: "This holds an @ (or %40 in a link) with something right before it and a name with a dot right after it, as an email address has. A pinned package counts too. Reword it, or describe such a link in words.",
  phone_number: "This holds many digits with at most a space, dot, hyphen or bracket or two between them, as a phone number has. A long number, such as a run id, and a date with a time count too. Shorten it, or put a word between the digits.",
  ip_address: "This holds four numbers with dots between them, or hex digits with :: or many colons, as an IP address has. A version can look the same. Reword it.",
  uuid: "This holds five groups of hex digits joined by hyphens, as a UUID has. Remove it.",
  hex_id: "This holds a long run of hex digits, as a hash or an id has. Shorten or remove it; a link to a commit goes in evidence.",
  credential_shape: "This has the shape of a secret: a GitHub token, an AWS key id, the first line of a key block, or a short JSON member that private keys have, such as \"d\" or \"k\". If it is real, replace that key. Remove it either way.",
  long_opaque_run: "This holds a long run of letters, digits, hyphens and underscores, as a secret has. A long name counts too. Shorten it or break it up.",
  private_term: "This holds one of the Owner's private terms, whatever joins its words. Reword it without the term.",
  not_canonical: "This isn't stored as the Library writes it. Import the Proposal again from its source.",
  already_withdrawn: "This Lesson is withdrawn. Use one that isn't.",
  audience_not_offered: "This Audience isn't offered yet. Use owner or public.",
  audience_not_yours: "An agent doesn't choose who may read a Lesson. Leave audience out; if everyone could read it, say so in review_note.",
  handed_in_by_agent: "An agent handed this in. It can't be approved until a page shows the Owner all of its text.",
  out_of_range: "This number isn't a whole one from 1 up, or doesn't fit the others beside it.",
});

/** One problem as the answer names it. Only `use_known_label` has `known`: the label to use, one the caller may see already or the config names. */
export type NamedProblem = { readonly path: string; readonly rule: string; readonly fix: string; readonly known?: string };

/** A Proposal the core refused: its place in the call, from 1, its problems in the core's order, and the log's fixed reason. */
export type RefusedProposal = { readonly proposal: number; readonly problems: readonly NamedProblem[]; readonly reason: string };

/** A core problem in the answer's words. */
function named(problem: unknown): NamedProblem[] {
  const { path, rule } = (problem ?? {}) as { path?: unknown; rule?: unknown };
  if (typeof path !== "string" || typeof rule !== "string") return [];
  return [{ path, rule, fix: Object.hasOwn(FIXES, rule) ? FIXES[rule as Rule] : GENERAL_FIX }];
}

type CoreError = { readonly type: string; readonly detail?: unknown };

/** Proposal `index` (from 0) as the core refused it; undefined when the error isn't a refusal of the Proposal. `tool` is the word the log's reason starts with. */
export function refusedProposal(index: number, error: CoreError, tool = "import"): RefusedProposal | undefined {
  if (error.type === "UseKnownLabel") {
    const { known } = error.detail as { known: string };
    const problem = { path: "$.source_label", rule: "use_known_label", fix: FIXES.use_known_label, known };
    return { proposal: index + 1, problems: [problem], reason: `${tool}:use_known_label` };
  }
  if (error.type !== "Refused") return undefined;
  const problems = (error.detail as { problems?: unknown } | undefined)?.problems;
  return { proposal: index + 1, problems: Array.isArray(problems) ? problems.flatMap(named) : [], reason: `${tool}:${reasonOf(error)}` };
}

/**
 * The approval form's refusal of one Proposal: the form was made for that
 * Proposal alone, so each path is the whole Proposal, `$`.
 */
export function refusedByForm(index: number, error: CoreError, tool = "import"): RefusedProposal | undefined {
  const refused = refusedProposal(index, error, tool);
  return refused && { ...refused, problems: refused.problems.map((p) => ({ ...p, path: "$" })) };
}

function nothingStored(refused: readonly unknown[], note: string, reason: string): ToolOutcome {
  return outcome(okAnswer({ imported: [], refused, note: `Nothing was stored. ${note}` }), reason);
}

/** What the sentences leave out because it holds for all of them: what a path can mean, and that the nets read look-alikes (D-366). */
export const HOW_TO_READ =
  "A path of $ is the whole Proposal, whose texts are also read together, so the cause can be split between two or three fields. $.themes is all the Themes, and a new $.source_label counts with them: they are also read together, and with the title. At a new link in evidence, the site's name is also read on its own, with its dots and hyphens as spaces: link to another site, or describe the evidence in words. A # in a path is a key's position in its object, from 0. A character that looks like another is read as that one too.";

/**
 * As many of one Proposal's problems as `room` and MAX_NAMED_PER_PROPOSAL
 * leave, and how many `more` it has. The core stops counting at its own limit
 * and says so last: that is shown whenever anything is, and never counted as
 * one `more`.
 */
export function shownProblems(problems: readonly NamedProblem[], room: number): { readonly problems: readonly NamedProblem[]; readonly more?: number } {
  const cut = problems.filter((p) => p.rule === "too_many_problems");
  const real = problems.filter((p) => p.rule !== "too_many_problems");
  const most = Math.min(MAX_NAMED_PER_PROPOSAL, room);
  const some = real.slice(0, Math.max(0, most - cut.length));
  const shown = most === 0 ? [] : [...some, ...cut];
  const more = real.length - some.length;
  return more === 0 ? { problems: shown } : { problems: shown, more };
}

/**
 * An import with refused Proposals: every one is named, with at most
 * MAX_NAMED_PER_PROPOSAL of its problems and MAX_NAMED in all, and how many
 * `more` it has. The log gets the first one's reason.
 */
export function importRefused(refused: readonly [RefusedProposal, ...RefusedProposal[]]): ToolOutcome {
  let left = MAX_NAMED;
  const entries = refused.map(({ proposal, problems }) => {
    const shown = shownProblems(problems, left);
    left -= shown.problems.length;
    return { proposal, ...shown };
  });
  return nothingStored(entries, `Fix the refused Proposals, then import all of them again. ${HOW_TO_READ}`, refused[0].reason);
}

/** An import of more than MAX_IMPORT_PROPOSALS: refused whole, nothing read. */
export function batchTooLarge(): ToolOutcome {
  return nothingStored([], `An import takes at most ${MAX_IMPORT_PROPOSALS} Proposals. Split it into smaller ones.`, "max_import_batch");
}

/** What an import says of a text that an agent handed in (D-465): the problem's sentence, and the answer's note. */
export const AGENTS_TEXT = Object.freeze({
  fix: "An agent handed in a Proposal with this same text, the one in reference. It waits for the page that shows the Owner all of it, and can't be imported instead.",
  note: "Nothing was stored. Leave out the ones named here to import the others. If one is a Lesson of the Owner's own that only shares a title or a What we learned, ask the Owner to choose other words for it.",
});

/**
 * An import with the title or the What we learned of agents' Proposals: each
 * is named by its place in the call, with the agent's Proposal it matches at
 * each field.
 */
export function agentsText(matches: readonly { readonly index: number; readonly title: string | null; readonly learned: string | null }[]): ToolOutcome {
  const problem = (path: string, reference: string | null) => (reference === null ? [] : [{ path, rule: "handed_in_by_agent", fix: AGENTS_TEXT.fix, reference }]);
  const refused = matches.map(({ index, title, learned }) => ({ proposal: index + 1, problems: [...problem("$.title", title), ...problem("$.what_we_learned", learned)] }));
  return outcome(okAnswer({ imported: [], refused, note: AGENTS_TEXT.note }), "import:handed_in_by_agent");
}

/** An import whose guard found it would pass MAX_OPEN_PROPOSALS: nothing stored. */
export function tooManyOpen(): ToolOutcome {
  return nothingStored([], `It would pass the most open Proposals, ${MAX_OPEN_PROPOSALS}. Approve or decline some first, or import fewer.`, "max_open_proposals");
}
