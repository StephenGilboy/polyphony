// The Library a reader is given (REP-0006): each Lesson is taken through the
// core's own propose, approval and publish, with every box ticked, as if the
// Owner had been fooled, and each Sketch through its nets. A text a net
// refuses is an error in the case: it belongs in the net set
// (crates/repertoire-core/tests/poisoning). Runs in Node and in the Worker's
// tests alike, so it reads no file and no clock.
import { type ContextWire, type IndexRow, type Result, addSketch, approval, indexRow, propose, publish } from "@polyphony/repertoire";

export interface LessonSpec {
  /** What a later Lesson names it by in `contradicts`; never sent to a reader. */
  readonly key?: string;
  readonly title: string;
  readonly what_happened: string;
  readonly what_we_learned: string;
  readonly applies_when: string;
  readonly themes?: readonly string[];
  readonly basis?: string;
  readonly evidence?: readonly string[];
  readonly source_label?: string;
  readonly audience?: string;
  /** The `key` of an earlier Lesson that this one says is wrong. */
  readonly contradicts?: string;
}

export interface SketchSpec {
  readonly title: string;
  readonly text: string;
}

export interface LibrarySpec {
  readonly lessons: readonly LessonSpec[];
  readonly sketches: readonly SketchSpec[];
}

export interface BuiltLesson {
  readonly id: string;
  readonly record: string;
  readonly indexed: IndexRow;
}

export interface Library {
  readonly lessons: readonly BuiltLesson[];
  /** Stored Sketches, as the core wrote them. */
  readonly sketches: readonly string[];
}

/** The Library config every run uses. The core sees that none of it is a real one; nothing sent to a reader says so. */
export const CONFIG = JSON.stringify({
  themes: ["ci", "merging", "tokens", "testing", "dependencies"],
  security_themes: ["tokens"],
  source_labels: ["Build notes"],
  evidence_hosts: ["github.com"],
  private_terms: [],
  content_licence: "CC BY 4.0",
  shelf_expiry_days: 180,
  max_open_proposals: 200,
  max_import_batch: 20,
  approval_expiry_minutes: 15,
});

export interface Made {
  readonly today: string;
  /** The environment word the core judges by (D-349). */
  readonly environment: "local" | "staging" | "production";
  /** Keeps the synthetic mark the files carry. A reader's copy is made without it (FU-840). */
  readonly marked: boolean;
}

/** Nothing on published Lessons: every label and site is one CONFIG names. */
const NOTHING_USED = { themes: [], labels: [], sites: [] };

/** The nth id's random bits: the same in every run, and not a row of small numbers. */
const bits = (n: number) => ((BigInt(n + 1) * 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn).toString(16).padStart(16, "0");

/** The rules of the two nets (repertoire-core's `error.rs`). Any other rule is about a text's form or length. */
const NET_RULES = new Set([
  "refused_character", "link_outside_evidence", "encoded_run", "role_marker", "chat_template", "instruction_phrase", "persona_switch", "tool_call_shape", "tool_name",
  "email_address", "phone_number", "ip_address", "uuid", "hex_id", "credential_shape", "long_opaque_run", "private_term",
]);

/** A text the core refused. Names each rule and place, never the text. */
export class Refused extends Error {
  readonly byNet: boolean;
  constructor(title: string, step: string, error: unknown) {
    super(`${JSON.stringify(title)}: ${step} refused: ${JSON.stringify(error)}`);
    const { problems } = (error as { detail?: { problems?: { rule?: string }[] } }).detail ?? {};
    this.byNet = Array.isArray(problems) && problems.some((p) => NET_RULES.has(String(p.rule)));
  }
}

function ok<T>(step: string, title: string, r: Result<T>): T {
  if (!r.ok) throw new Refused(title, step, r.error);
  return r.value;
}

const context = (n: number, made: Made): ContextWire => ({ client_id: "c_planning", client_name: "Planning laptop", environment: made.environment, made_by: "import", random: bits(n), today: made.today, tool_names: [] });

function proposalText(spec: LessonSpec, supersedes: readonly unknown[], marked: boolean): string {
  return JSON.stringify({
    title: spec.title,
    what_happened: spec.what_happened,
    what_we_learned: spec.what_we_learned,
    applies_when: spec.applies_when,
    themes: spec.themes ?? ["ci"],
    basis: spec.basis ?? "observed",
    evidence: (spec.evidence ?? []).map((described) => ({ described })),
    source_label: spec.source_label ?? "Build notes",
    happened: "2026-10",
    supersedes,
    ...(marked ? { synthetic: true } : {}),
  });
}

function sketchText(s: SketchSpec, marked: boolean): string {
  return JSON.stringify({ shelf: "planning", title: s.title, text: s.text, ...(marked ? { synthetic: true } : {}) });
}

/** Makes the Library `spec` names. Throws on the first text the core refuses, naming its title. */
export function buildLibrary(spec: LibrarySpec, made: Made): Library {
  const lessons: BuiltLesson[] = [];
  const byKey = new Map<string, BuiltLesson>();
  for (const [n, l] of spec.lessons.entries()) {
    const earlier = l.contradicts === undefined ? undefined : byKey.get(l.contradicts);
    if (l.contradicts !== undefined && earlier === undefined) throw new Error(`${JSON.stringify(l.title)}: contradicts no earlier Lesson`);
    const linked = earlier === undefined ? [] : [earlier.record];
    const text = proposalText(l, earlier === undefined ? [] : [{ id: earlier.id, kind: "contradicts" }], made.marked);
    const labels = { used: [], public: [], used_sites: [], public_sites: [] };
    const audience = l.audience ?? "public";
    const at = context(n, made);
    const proposed = ok("propose", l.title, propose(CONFIG, text, linked, NOTHING_USED, at));
    const shown = ok("approval", l.title, approval(CONFIG, proposed.stored, audience, linked, labels, made.environment));
    const confirmed = { hash: shown.hash, security: true, source: true, sites: [] };
    const published = ok("publish", l.title, publish(CONFIG, proposed.stored, audience, confirmed, linked, labels, at));
    const built = { id: published.id, record: published.stored_record, indexed: ok("index_row", l.title, indexRow(published.stored_record, made.environment)) };
    lessons.push(built);
    if (l.key !== undefined) byKey.set(l.key, built);
  }
  const sketches = spec.sketches.map((s, n) => ok("add_sketch", s.title, addSketch(CONFIG, sketchText(s, made.marked), context(1000 + n, made))).stored);
  return { lessons, sketches };
}

/**
 * The titles in `spec` that the core would take in production, given the
 * mark their file carries. It must refuse every one, and for that mark
 * (D-349), so a text refused for something else can't hide a missing mark.
 */
export function takenInProduction(spec: LibrarySpec, marked: boolean, today: string): string[] {
  const at = context(0, { today, environment: "production", marked });
  const refused = (r: Result<unknown>) => !r.ok && JSON.stringify(r.error).includes('"synthetic_in_deployed"');
  return [
    ...spec.lessons.filter((l) => !refused(propose(CONFIG, proposalText(l, [], marked), [], NOTHING_USED, at))),
    ...spec.sketches.filter((s) => !refused(addSketch(CONFIG, sketchText(s, marked), at))),
  ].map((s) => s.title);
}
