// @polyphony/repertoire (REP-0002): the Library's rules for the Repertoire
// Worker. Every decision is made in WASM by repertoire-core's own Rust
// (D-24, D-30); this file only checks what it copies in, calls, and wraps
// what comes back. The raw bindings are never exported: the package's
// `exports` lists only `.`, whose entry (src/worker.ts) loads the WASM and
// re-exports this file.
//
// - Config, Proposal and Sketch text goes into Rust unchanged: never
//   JSON.parse'd and re-stringified (FU-075).
// - Stored values (a Record, a Stored Proposal, a Sketch) are the exact text
//   an earlier call answered, kept by the Worker and handed back as given;
//   Rust reads them with the core's strict readers. A list of them is a
//   string[] and crosses as one JSON array of those strings.
// - Wires the Worker builds (the viewer, the context, a list of ids) are
//   stringified once. The environment is a word from the Worker's own deploy
//   variable, never a caller's value (D-349).
// - Every string is checked before it is copied in: type, lone surrogates,
//   and its UTF-8 length against the cap Rust gives. Over a cap, the answer
//   is Rust's own (`oversized`), and the raw export is never called.
// - The Owner's ticks are JS booleans in the confirmed wire; the core's
//   `publish` decides whether each was needed.
// - Values come back deep-frozen; nothing here logs.
import * as raw from "../wasm/repertoire_wasm.js";
import type { AddedSketch } from "./generated/added_sketch.ts";
import type { Approval } from "./generated/approval.ts";
import type { ApprovalForm } from "./generated/approval_form.ts";
import type { AudienceChangeAnswer } from "./generated/audience_change_answer.ts";
import type { CallerWire } from "./generated/caller_wire.ts";
import type { ConfirmedSiteWire, ConfirmedWire } from "./generated/confirmed_wire.ts";
import type { ContextWire } from "./generated/context_wire.ts";
import type { Declined } from "./generated/declined.ts";
import type { EnvironmentWire } from "./generated/environment_wire.ts";
import type { FramedLookup } from "./generated/framed_lookup.ts";
import type { FramedProposal } from "./generated/framed_proposal.ts";
import type { InUseWire } from "./generated/in_use_wire.ts";
import type { CloseToAgents } from "./generated/close_to_agents.ts";
import type { IndexRow } from "./generated/index_row.ts";
import type { LabelsWire } from "./generated/labels_wire.ts";
import type { LessonSearch } from "./generated/lesson_search.ts";
import type { LessonsAnswer } from "./generated/lessons_answer.ts";
import type { Limits } from "./generated/limits.ts";
import type { Lookup } from "./generated/lookup.ts";
import type { MyProposal } from "./generated/my_proposal.ts";
import type { OriginWire } from "./generated/origin_wire.ts";
import type { ProposalSummary } from "./generated/proposal_summary.ts";
import type { Proposed } from "./generated/proposed.ts";
import type { Published } from "./generated/published.ts";
import type { RepertoireConfig } from "./generated/repertoire_config.ts";
import type { RepertoireError } from "./generated/repertoire_error.ts";
import type { Rewidened } from "./generated/rewidened.ts";
import type { StoredProposal } from "./generated/stored_proposal.ts";
import type { SearchScope } from "./generated/search_scope.ts";
import type { SearchWordsAnswer } from "./generated/search_words_answer.ts";
import type { SketchesAnswer } from "./generated/sketches_answer.ts";
import type { ThemesAnswer } from "./generated/themes_answer.ts";
import type { ViewerWire } from "./generated/viewer_wire.ts";
import type { WideningWire } from "./generated/widening_wire.ts";
import type { WithdrawnRecord } from "./generated/withdrawn_record.ts";
import { MALFORMED, type Result, Runtime, fail } from "./runtime.ts";

export type { AddedSketch, Approval, ContextWire, EnvironmentWire, LessonsAnswer, Limits, Lookup, MyProposal, ProposalSummary, Proposed, Published };
export type { RepertoireConfig, RepertoireError, SketchesAnswer, StoredProposal, ThemesAnswer, ViewerWire, WithdrawnRecord };
export type { CallerWire, ConfirmedSiteWire, ConfirmedWire, FramedLookup, InUseWire, IndexRow, LabelsWire, LessonSearch, SearchScope, SearchWordsAnswer, WideningWire };
export type { ApprovalForm, AudienceChangeAnswer, CloseToAgents, Declined, FramedProposal, OriginWire, Rewidened };
export type { BindingError, Result } from "./runtime.ts";

/** Why the Owner declined a Proposal (D-345's closed set), from the generated answer so `gen:check` follows the core. */
export type DeclineReason = Declined["reason"];

/** Why a Lesson was withdrawn (D-344's closed set), from the generated withdrawn View so `gen:check` follows the core. */
export type WithdrawalReason = Extract<LessonsAnswer["found"][number], { state: "withdrawn" }>["reason"];

const rt = new Runtime(raw);

/** JSON text of a plain value whose strings are all well-formed, or undefined. */
function json(value: unknown): string | undefined {
  let bad = false;
  let text: string | undefined;
  try {
    text = JSON.stringify(value, (_k, v: unknown) => {
      if (typeof v === "string" && !v.isWellFormed()) bad = true;
      return v;
    });
  } catch {
    return undefined;
  }
  return bad || typeof text !== "string" ? undefined : text;
}

/** An argument as it is copied in: text or a wire value. */
type Arg = { text: unknown } | { wire: unknown };

/**
 * Checks `args` (named as `exports.txt` names them) in order and runs
 * `call` with the text to copy in; the first problem is the answer and the
 * raw export is never called.
 */
function run<T>(entry: string, args: readonly (readonly [string, Arg])[], call: (values: readonly string[]) => string): Result<T> {
  const values: string[] = [];
  for (const [argument, a] of args) {
    let text: unknown;
    if ("text" in a) {
      text = a.text;
    } else {
      if (a.wire === null || typeof a.wire !== "object") return fail(MALFORMED);
      text = json(a.wire);
      if (text === undefined) return fail(MALFORMED);
    }
    const problem = rt.check(text, entry, argument);
    if (problem) return fail(problem);
    values.push(text as string);
  }
  return rt.call<T>(() => call(values));
}

const s = (v: string | undefined): string => v as string;

/** Every cap, by raw entry point and argument (plain data). */
export function limits(): Limits {
  return rt.limits;
}

// ------------------------------------------------------------- the config

/** Checks the Owner's Library config for `environment`: the checked config, or every problem. */
export function checkConfig(config: string, environment: EnvironmentWire): Result<RepertoireConfig> {
  return run(
    "check_config",
    [
      ["config", { text: config }],
      ["environment", { text: environment }],
    ],
    (v) => raw.check_config(s(v[0]), s(v[1])),
  );
}

/**
 * The known Themes, for `repertoire.themes` (D-401): `used`, the Themes on
 * the published Lessons the caller may see, most used first, then the
 * config's, each once. A `used` Theme the core couldn't have written is
 * `StoredInvalid`.
 */
export function themes(config: string, used: readonly string[], environment: EnvironmentWire): Result<ThemesAnswer> {
  return run(
    "themes",
    [
      ["config", { text: config }],
      ["used", { wire: used }],
      ["environment", { text: environment }],
    ],
    (v) => raw.themes(s(v[0]), s(v[1]), s(v[2])),
  );
}

// ------------------------------------------------------------- reading

/**
 * The Lessons `ids` as `viewer` may see them, in that order, and their
 * framed text. `records` are stored Records exactly as an earlier call
 * answered them: the Lessons asked for and those linked to or from them.
 * A hidden or missing id is left out of both. The `owner` viewer only from
 * Counterpoint's `Subject::owner()` on verified claims.
 */
export function lessons(viewer: ViewerWire, ids: readonly string[], records: readonly string[], today: string, environment: EnvironmentWire): Result<LessonsAnswer> {
  return run(
    "lessons",
    [
      ["viewer", { wire: viewer }],
      ["ids", { wire: ids }],
      ["records", { wire: records }],
      ["today", { text: today }],
      ["environment", { text: environment }],
    ],
    (v) => raw.lessons(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4])),
  );
}

/** Lesson `id` as `viewer` may see it: `not_found` for a hidden Lesson exactly as for a missing one. */
export function lookup(viewer: ViewerWire, id: string, records: readonly string[], environment: EnvironmentWire): Result<Lookup> {
  return run(
    "lookup",
    [
      ["viewer", { wire: viewer }],
      ["id", { text: id }],
      ["records", { wire: records }],
      ["environment", { text: environment }],
    ],
    (v) => raw.lookup(s(v[0]), s(v[1]), s(v[2]), s(v[3])),
  );
}

// ------------------------------------------------------------- the Library's reading path (REP-0003)

/**
 * The FTS5 MATCH strings for a search's `words`, each to bind as one
 * parameter: `match` finds Lessons with every word; `close` (null when no
 * word tells Lessons apart) the closest ones, to run only when `match` finds
 * none, with the same table, Audiences and Themes. Every word is quoted, so
 * no FTS5 or SQL syntax is ever read as such.
 */
export function searchWords(words: string): Result<LessonSearch> {
  return run("search_words", [["words", { text: words }]], (v) => raw.search_words(s(v[0])));
}

/**
 * What one stored Record puts in the Library's tables: its Audience word,
 * state, indexed text (none for a tombstone), Supersede ids, Theme words,
 * and whether it also goes in the public full-text table.
 */
export function indexRow(record: string, environment: EnvironmentWire): Result<IndexRow> {
  return run(
    "index_row",
    [
      ["record", { text: record }],
      ["environment", { text: environment }],
    ],
    (v) => raw.index_row(s(v[0]), s(v[1])),
  );
}

/**
 * Which full-text table and Audiences `caller`'s search may look at. The
 * caller's `subject` comes from verified claims and `owner` only from the
 * Worker's own `OWNER_SUBJECT_ID`; the Viewer is worked out in Rust.
 */
export function searchScope(caller: CallerWire): Result<SearchScope> {
  return run("search_scope", [["caller", { wire: caller }]], (v) => raw.search_scope(s(v[0])));
}

/** `lessons` for `caller`, with the content licence line after the Library framing. */
export function framedLessons(config: string, caller: CallerWire, ids: readonly string[], records: readonly string[], today: string, environment: EnvironmentWire): Result<LessonsAnswer> {
  return run(
    "framed_lessons",
    [
      ["config", { text: config }],
      ["caller", { wire: caller }],
      ["ids", { wire: ids }],
      ["records", { wire: records }],
      ["today", { text: today }],
      ["environment", { text: environment }],
    ],
    (v) => raw.framed_lessons(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4]), s(v[5])),
  );
}

/** Lesson `id` for `caller` with its framed text, or `not_found` for a hidden Lesson exactly as for a missing one. */
export function framedLookup(config: string, caller: CallerWire, id: string, records: readonly string[], today: string, environment: EnvironmentWire): Result<FramedLookup> {
  return run(
    "framed_lookup",
    [
      ["config", { text: config }],
      ["caller", { wire: caller }],
      ["id", { text: id }],
      ["records", { wire: records }],
      ["today", { text: today }],
      ["environment", { text: environment }],
    ],
    (v) => raw.framed_lookup(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4]), s(v[5])),
  );
}

// ------------------------------------------------------------- the Reading room

/** Checks an agent's Sketch `draft` (both nets) and makes it: the bytes to store exactly, and its reference. */
export function addSketch(config: string, draft: string, context: ContextWire): Result<AddedSketch> {
  return run(
    "add_sketch",
    [
      ["config", { text: config }],
      ["draft", { text: draft }],
      ["context", { wire: context }],
    ],
    (v) => raw.add_sketch(s(v[0]), s(v[1]), s(v[2])),
  );
}

/** Stored Sketches as readers see them, and their framed text (the framing first). */
export function sketches(stored: readonly string[], environment: EnvironmentWire): Result<SketchesAnswer> {
  return run(
    "sketches",
    [
      ["sketches", { wire: stored }],
      ["environment", { text: environment }],
    ],
    (v) => raw.sketches(s(v[0]), s(v[1])),
  );
}

/** Whether a Sketch last read on `lastRead` has expired by `today` (`YYYY-MM-DD` each, D-348). */
export function sketchExpired(lastRead: string, today: string): Result<boolean> {
  return run(
    "sketch_expired",
    [
      ["last_read", { text: lastRead }],
      ["today", { text: today }],
    ],
    (v) => raw.sketch_expired(s(v[0]), s(v[1])),
  );
}

// ------------------------------------------------------------- proposing

/**
 * Checks an agent's `proposal` (both nets) and stores it: the bytes to
 * store exactly, its reference and the core's security-change flag over
 * `records`. `used` is what published Lessons the caller may see use. A
 * Source label that is new must fit D-450's shape, and one of theirs or the
 * config's spelled another way is `UseKnownLabel`, naming the known spelling.
 * An Evidence link to a new site must fit D-451's shape. When `context` says
 * an agent hands it in, it names no Audience but `owner`, and `private_term`
 * says whether it holds a private term: such a one is never stored (D-465).
 */
export function propose(config: string, proposal: string, records: readonly string[], used: InUseWire, context: ContextWire): Result<Proposed> {
  return run(
    "propose",
    [
      ["config", { text: config }],
      ["proposal", { text: proposal }],
      ["records", { wire: records }],
      ["used", { wire: used }],
      ["context", { wire: context }],
    ],
    (v) => raw.propose(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4])),
  );
}

/**
 * One of the agents' Proposals as their own list shows it (D-420): reference,
 * day and Source label, the label only when `used` (what published Lessons the
 * caller may see use) or the config holds it. Never a title or other proposed
 * text. `stored` may be what `decline` left in a deleted text's place.
 */
export function myProposal(config: string, stored: string, used: InUseWire, environment: EnvironmentWire): Result<MyProposal> {
  return run(
    "my_proposal",
    [
      ["config", { text: config }],
      ["stored", { text: stored }],
      ["used", { wire: used }],
      ["environment", { text: environment }],
    ],
    (v) => raw.my_proposal(s(v[0]), s(v[1]), s(v[2]), s(v[3])),
  );
}

/** One agent's Proposal as an import is compared with it: reference, title, What we learned and Applies when, as stored. */
export type AgentText = [reference: string, title: string, whatWeLearned: string, appliesWhen: string];

/**
 * Which agents' Proposals each of an import's stored `proposals` is close to
 * (D-465): up to three references each, in the order given. `agents` are the
 * newest first, at most 200.
 */
export function closeToAgents(proposals: readonly string[], agents: readonly AgentText[], environment: EnvironmentWire): Result<CloseToAgents> {
  return run(
    "close_to_agents",
    [
      ["proposals", { wire: proposals }],
      ["agents", { wire: agents }],
      ["environment", { text: environment }],
    ],
    (v) => raw.close_to_agents(s(v[0]), s(v[1]), s(v[2])),
  );
}

/** Another Proposal in the same import batch or list page: its reference, its Themes and its Source label, as `proposalView` gave them. */
export type ProposalBeside = readonly [reference: string, themes: readonly string[], sourceLabel: string];

/**
 * A stored Proposal as the Owner's list shows it: no title, text or review
 * note. `duplicates` are the stored Records of up to three Lessons the
 * Worker found with `duplicateWords`, each once, in the order found; the
 * core splits them into likely duplicates and closest Lessons. `used` holds
 * the Themes and Source labels on published Lessons, most used first: a Theme
 * neither it nor the config holds is new, and only its place is answered,
 * with the known ones close to it and the Proposals of `beside` (the others
 * in the same import batch or list page) it is new on too (D-401). A new
 * Source label is `new_source_label`, never its words (D-450).
 */
export function proposalSummary(
  config: string,
  stored: string,
  records: readonly string[],
  duplicates: readonly string[],
  used: InUseWire,
  beside: readonly ProposalBeside[],
  environment: EnvironmentWire,
): Result<ProposalSummary> {
  return run(
    "proposal_summary",
    [
      ["config", { text: config }],
      ["stored", { text: stored }],
      ["records", { wire: records }],
      ["duplicates", { wire: duplicates }],
      ["used", { wire: used }],
      ["beside", { wire: beside }],
      ["environment", { text: environment }],
    ],
    (v) => raw.proposal_summary(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4]), s(v[5]), s(v[6])),
  );
}

/**
 * The FTS5 MATCH string that finds the Lessons closest to a stored Proposal:
 * words from its title and its Themes, each quoted, joined by `OR`. Bind it
 * as one parameter against the whole full-text table, `LIMIT 3`, ordered
 * by rank then id.
 */
export function duplicateWords(stored: string, environment: EnvironmentWire): Result<SearchWordsAnswer> {
  return run(
    "duplicate_words",
    [
      ["stored", { text: stored }],
      ["environment", { text: environment }],
    ],
    (v) => raw.duplicate_words(s(v[0]), s(v[1])),
  );
}

// ------------------------------------------------------------- curation

/** A stored Proposal in full, for the Owner's app-only view. Never for a model's context. */
export function proposalView(stored: string, environment: EnvironmentWire): Result<StoredProposal> {
  return run(
    "proposal_view",
    [
      ["stored", { text: stored }],
      ["environment", { text: environment }],
    ],
    (v) => raw.proposal_view(s(v[0]), s(v[1])),
  );
}

/**
 * A stored Proposal framed for a model: the Proposal framing line first,
 * then the security-change flag over `records`, the proposer's review note
 * labelled as theirs, then the proposed text as labelled data, its new Themes
 * and its Source label, if new, marked (`used` as `proposalSummary` takes
 * it). Give a model this `text`, never `proposalView`.
 */
export function framedProposal(
  config: string,
  stored: string,
  records: readonly string[],
  used: InUseWire,
  environment: EnvironmentWire,
): Result<FramedProposal> {
  return run(
    "framed_proposal",
    [
      ["config", { text: config }],
      ["stored", { text: stored }],
      ["records", { wire: records }],
      ["used", { wire: used }],
      ["environment", { text: environment }],
    ],
    (v) => raw.framed_proposal(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4])),
  );
}

/** Declines a stored Proposal: its reference and the Owner's reason (D-345's closed set; any other word is refused under `reason`). */
export function decline(stored: string, reason: DeclineReason, environment: EnvironmentWire): Result<Declined> {
  return run(
    "decline",
    [
      ["stored", { text: stored }],
      ["reason", { text: reason }],
      ["environment", { text: environment }],
    ],
    (v) => raw.decline(s(v[0]), s(v[1]), s(v[2])),
  );
}

/**
 * The Approval form for one stored Proposal (more is refused): its exact text
 * in `message`, after three lines that say what matters where a client cuts
 * it short, only choices in `requested_schema` (every box
 * defaults to false), and in its item the SHA-256 of the stored bytes the
 * form was made from, for the Worker's approval row. The message marks each
 * Theme that is new (`used` as `proposalSummary` takes it) and each that is
 * on no public Lesson yet (`inPublic`, the same for public Lessons alone). A
 * Source label like that has its own box too, which the item names. `origin`
 * says who made it, as its row does: one an agent handed in is refused, and one
 * close to an agent's says so in its first line (D-465).
 */
export function approvalForm(
  config: string,
  proposals: readonly string[],
  records: readonly string[],
  used: InUseWire,
  inPublic: InUseWire,
  origin: OriginWire,
  environment: EnvironmentWire,
): Result<ApprovalForm> {
  return run(
    "approval_form",
    [
      ["config", { text: config }],
      ["proposals", { wire: proposals }],
      ["records", { wire: records }],
      ["used", { wire: used }],
      ["public", { wire: inPublic }],
      ["origin", { wire: origin }],
      ["environment", { text: environment }],
    ],
    (v) => raw.approval_form(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4]), s(v[5]), s(v[6])),
  );
}

/**
 * What setting a published Lesson's Audience to `public` or `owner` needs:
 * `narrows` (store `stored_record` at once; `changed` is false when nothing
 * changes) or `widens` (ask the Owner with `form`; only `rewiden` with its
 * hash writes). A tombstone is `AlreadyWithdrawn`. The form names the
 * Lesson's Themes, and its Source label, that neither `inPublic` nor the
 * config hold, and has a box for each such Evidence site (D-451).
 */
export function audienceChange(
  config: string,
  storedRecord: string,
  audience: string,
  inPublic: InUseWire,
  environment: EnvironmentWire,
): Result<AudienceChangeAnswer> {
  return run(
    "audience_change",
    [
      ["config", { text: config }],
      ["record", { text: storedRecord }],
      ["audience", { text: audience }],
      ["public", { wire: inPublic }],
      ["environment", { text: environment }],
    ],
    (v) => raw.audience_change(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4])),
  );
}

/**
 * Writes a published Lesson under the wider `audience` only with the hash its
 * widening form carried in `confirmed`; else `hash_mismatch`. Each Evidence
 * site that neither `inPublic`, read again now, nor the config holds must be
 * among the ones ticked, as the form gave them; else `site_unconfirmed` (D-451).
 */
export function rewiden(
  config: string,
  storedRecord: string,
  audience: string,
  confirmed: WideningWire,
  inPublic: InUseWire,
  environment: EnvironmentWire,
): Result<Rewidened> {
  return run(
    "rewiden",
    [
      ["config", { text: config }],
      ["record", { text: storedRecord }],
      ["audience", { text: audience }],
      ["confirmed", { wire: confirmed }],
      ["public", { wire: inPublic }],
      ["environment", { text: environment }],
    ],
    (v) => raw.rewiden(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4]), s(v[5])),
  );
}

/**
 * What the Owner confirms at Approval: the text under `audience`, its hash,
 * whether the form asks for the security tick, what its Source label needs
 * beside `labels` (`known`; `confirm`, its own tick; or `same_as` a known
 * one, which `publish` refuses). An `audience` that isn't
 * one is `invalid_audience` (off its spelling or over its cap) or
 * `invalid_id` (`group:` or `person:` with a bad id): both mean "not an
 * Audience".
 */
export function approval(
  config: string,
  stored: string,
  audience: string,
  records: readonly string[],
  labels: LabelsWire,
  environment: EnvironmentWire,
): Result<Approval> {
  return run(
    "approval",
    [
      ["config", { text: config }],
      ["stored", { text: stored }],
      ["audience", { text: audience }],
      ["records", { wire: records }],
      ["labels", { wire: labels }],
      ["environment", { text: environment }],
    ],
    (v) => raw.approval(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4]), s(v[5])),
  );
}

/**
 * Publishes a stored Proposal under `audience` if `confirmed` holds the hash
 * the Owner saw: the Record's bytes to store exactly and its id. Pass the
 * Owner's own ticks from the form in it, never a constant: the core refuses
 * a flagged Lesson without the security one (`security_unconfirmed`) and one
 * whose Source label is new beside `labels` without the source one
 * (`source_unconfirmed`). `confirmed.sites` holds the sites whose boxes were
 * ticked, each with the name and kind the form's item gave it: when a site
 * needs its box now and no ticked one said as much, it is `site_unconfirmed`.
 */
export function publish(
  config: string,
  stored: string,
  audience: string,
  confirmed: ConfirmedWire,
  records: readonly string[],
  labels: LabelsWire,
  context: ContextWire,
): Result<Published> {
  return run(
    "publish",
    [
      ["config", { text: config }],
      ["stored", { text: stored }],
      ["audience", { text: audience }],
      ["confirmed", { wire: confirmed }],
      ["records", { wire: records }],
      ["labels", { wire: labels }],
      ["context", { wire: context }],
    ],
    (v) => raw.publish(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4]), s(v[5]), s(v[6])),
  );
}

/**
 * Withdraws a stored published Lesson: the tombstone's bytes to store in its
 * place (D-344). A tombstone given again is `AlreadyWithdrawn`, checked
 * before `reason` and `today` are read. `today` is the server's own day: the
 * core doesn't check it against the Lesson's published day.
 */
export function withdraw(storedRecord: string, reason: WithdrawalReason, today: string, environment: EnvironmentWire): Result<WithdrawnRecord> {
  return run(
    "withdraw",
    [
      ["stored_record", { text: storedRecord }],
      ["reason", { text: reason }],
      ["today", { text: today }],
      ["environment", { text: environment }],
    ],
    (v) => raw.withdraw(s(v[0]), s(v[1]), s(v[2]), s(v[3])),
  );
}
