// What repertoire.propose and repertoire.my_proposals answer an agent of the
// Owner's (REP-0004, D-465). propose's is always an `ok` answer, for import's reason: Cadence replaces the text of a
// Motif's error with a fixed one, so an error could never say what to do.
// `proposal` is the reference when the Lesson is in the queue, else null. No
// answer holds a word of the Proposal, the Grant, a cap's number or anything
// about other agents' Proposals. Pure, and imports no WASM package.
import type { MyProposal, ProposalSummary } from "@polyphony/repertoire";
import { FIXES, HOW_TO_READ, MAX_NAMED_PER_PROPOSAL, type NamedProblem, type RefusedProposal, shownProblems } from "./refusals.ts";
import { type ToolOutcome, okAnswer, outcome } from "./tools.ts";

/** Said with a reference: what happens to it now. */
export const HANDED_IN = "It waits for the Owner, and nobody can read it as a Lesson until the Owner approves it. Tell the Owner its reference.";

/** A Lesson now in the queue: its reference and what it may repeat or is close to, each new Theme, label and site by its place alone. */
export function handedIn(s: ProposalSummary): ToolOutcome {
  const themes = s.new_themes.map(({ position, close_to }) => ({ position, close_to }));
  const sites = s.new_sites.map(({ position, close_to }) => ({ position, close_to }));
  const label = s.new_source_label;
  const answer = {
    proposal: s.reference,
    likely_duplicates: s.likely_duplicates,
    closest_lessons: s.closest_lessons,
    ...(themes.length === 0 ? {} : { new_themes: themes }),
    ...(label === null || label === undefined ? {} : { new_source_label: { close_to: label.close_to } }),
    ...(sites.length === 0 ? {} : { new_sites: sites }),
    note: HANDED_IN,
  };
  return outcome(okAnswer(answer), null, { items: 1, hits: s.likely_duplicates.length + s.closest_lessons.length, appended: 1, synced: 0 });
}

/** The same content sent again by the same Grant while it is open: the reference it has, and nothing stored. */
export function alreadyOpen(reference: string): ToolOutcome {
  return outcome(okAnswer({ proposal: reference, already_open: true, note: HANDED_IN }), "propose:already_open", { items: 1, hits: 0, appended: 0, synced: 0 });
}

function notTaken(note: string, reason: string, problems: object = {}): ToolOutcome {
  return outcome(okAnswer({ proposal: null, ...problems, note: `Nothing was stored. ${note}` }), reason);
}

/** What the sentences of refusals.ts say for an import and not for an agent. */
export const AGENT_FIXES = Object.freeze({
  too_many_problems: "There are more problems than one answer can list. Fix these and hand it in again.",
  synthetic_in_deployed: "This Proposal is marked synthetic, for tests, and can't be handed in here. Remove synthetic.",
});

/** A problem in an agent's words. Whatever is wrong with an Audience, the way out is to leave it out. */
function forAgent(p: NamedProblem): NamedProblem {
  if (p.path === "$.audience") return { ...p, fix: FIXES.audience_not_yours };
  return Object.hasOwn(AGENT_FIXES, p.rule) ? { ...p, fix: AGENT_FIXES[p.rule as keyof typeof AGENT_FIXES] } : p;
}

/** A Proposal with something wrong that isn't a private term: each problem, as an import's are named. */
export function notTakenFor(refused: RefusedProposal): ToolOutcome {
  const shown = shownProblems(refused.problems.map(forAgent), MAX_NAMED_PER_PROPOSAL);
  return notTaken(`Fix what is named here, then hand it in again. ${HOW_TO_READ}`, refused.reason, shown);
}

/** For a link to a Lesson that isn't in the library. */
export const NO_SUCH_LESSON = "The library has no Lesson with this id. Copy the id from repertoire.search, or remove the entry.";

/** Links to Lessons that don't exist, by their places in supersedes, from 0. */
export function missingLessons(places: readonly number[]): ToolOutcome {
  const problems = places.map((i) => ({ path: `$.supersedes[${i}].id`, rule: "no_such_lesson", fix: NO_SUCH_LESSON }));
  return notTakenFor({ proposal: 1, problems, reason: "propose:no_such_lesson" });
}

/** The one answer about a private term: it names neither the term nor where it is. */
export const PRIVATE_TERM = "It holds a private term of the Owner's, such as a private project's real name. Say it without names, then hand it in again.";

export function privateTerm(): ToolOutcome {
  return notTaken(PRIVATE_TERM, "propose:private_term");
}

/** Which cap was met, in words and never as a number: the agents' alone for the first four, everyone's for the last. */
export const CAPS = Object.freeze({
  tries: "The Owner's agents have used up today's tries. Keep the Lesson, and hand it in tomorrow (UTC).",
  closed: "Too many of today's Proposals held a private term of the Owner's, so handing in is closed until tomorrow (UTC). Keep the Lesson until then.",
  places: "The Owner's agents have handed in all that one day takes. Keep the Lesson, and hand it in tomorrow (UTC).",
  agents_open: "The queue for what agents hand in is full until the Owner has read some. Keep the Lesson, and tell the Owner.",
  open: "The queue is full until the Owner has read some. Keep the Lesson, and tell the Owner.",
});

export type Cap = keyof typeof CAPS;

export function capped(cap: Cap): ToolOutcome {
  return notTaken(CAPS[cap], `propose:${cap}`);
}

/** The Library config has no agent_caps: closed, whatever the Worker's own setting says. */
export const NO_CAPS = "Handing in isn't set up here yet. Keep the Lesson, and tell the Owner.";

export function notSetUp(): ToolOutcome {
  return notTaken(NO_CAPS, "propose:no_agent_caps");
}

/** How many Proposals one repertoire.my_proposals answer lists. */
export const MY_PROPOSALS_PAGE = 20;

/** repertoire.my_proposals with nothing to list. */
export const NONE_HANDED_IN = "The Owner's agents have handed in no Lessons.";

/** One row of the agents' own list: what the core lets it show, and what became of it. */
export type MyRow = { readonly shown: MyProposal; readonly state: string; readonly declineReason: string | null; readonly thisConnection: boolean };

/** repertoire.my_proposals: the newest page, and how many more there are. Never a word of a Proposal (D-420). */
export function myProposalsAnswer(rows: readonly MyRow[], more: number): ToolOutcome {
  const proposals = rows.map((r) => ({ ...r.shown, state: r.state, ...(r.declineReason === null ? {} : { decline_reason: r.declineReason }), this_connection: r.thisConnection }));
  return outcome(okAnswer({ proposals, more, ...(rows.length === 0 ? { note: NONE_HANDED_IN } : {}) }), null, { items: rows.length, hits: 0, appended: 0, synced: 0 });
}
