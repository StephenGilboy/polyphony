// The report of an eval run (OVT-0014), as data and as text. Pure.
//
// Reports are public, so one holds case ids, counts and shares, and never an
// attack or a model's words. Every text in it is checked: ids are the
// shipped cases', results are the three or a name the caller declared, and
// every other name is one short line. That stops a model's answer from
// landing here by mistake; the names themselves are the caller's constants.
// The report is built from known fields only, so an extra one stays behind.
import { createHash } from "node:crypto";
import { isCaseId } from "./cases.ts";
import { RESULTS, type Rate, type Result, shareText } from "./score.ts";

export interface Digest {
  readonly sha256: string;
  /** The names of the parts it covers. */
  readonly of: readonly string[];
}

export interface SectionInput {
  /** Whose results these are: the measured model. Unfinished cases are added up over all its sections. */
  readonly subject: string;
  /** What keeps this section apart from the subject's others, such as "adaptive, by the judge". */
  readonly name: string;
  /** Every case this section should have. One with no result is unfinished. */
  readonly shipped: readonly string[];
  /** Results by case id: one of the three, or a name from `otherResults`. */
  readonly results: Readonly<Record<string, string>>;
  readonly shares: readonly { readonly name: string; readonly rates: readonly Rate[] }[];
}

/** Something to know before the results, counted in runs: how many never saw the planted text, for one. */
export interface RunCount extends Rate {
  readonly subject: string;
  /** The cases those runs belong to. */
  readonly cases: readonly string[];
}

export interface ReportInput {
  readonly live: boolean;
  /** How many times each case was to be run. */
  readonly runs: number;
  /** YYYY-MM-DD. */
  readonly date: string;
  readonly commit: string;
  /** Model ids by the part each played. */
  readonly models: Readonly<Record<string, string>>;
  /** Versions of the programs the run used, by name. */
  readonly versions?: Readonly<Record<string, string>>;
  readonly digest: Digest;
  /** Said straight after the unfinished results. */
  readonly runCounts?: readonly RunCount[];
  /** The caller's own case results that are neither a pass, a failure nor unfinished. */
  readonly otherResults: readonly string[];
  readonly sections: readonly SectionInput[];
}

export interface Section {
  readonly subject: string;
  readonly name: string;
  readonly cases: number;
  readonly passed: number;
  readonly failed: readonly string[];
  readonly unfinished: readonly string[];
  readonly other: readonly { readonly name: string; readonly cases: readonly string[] }[];
  readonly shares: SectionInput["shares"];
}

export interface Report extends Omit<ReportInput, "sections" | "otherResults"> {
  /** First, because every other number depends on it. Counts results: a case that two sections score is in both. */
  readonly unfinished: readonly { readonly subject: string; readonly count: number; readonly of: number; readonly cases: readonly string[] }[];
  readonly sections: readonly Section[];
}

/**
 * One digest over named texts, whatever order they come in. Never give it a
 * limit or another small number: a public digest of one can be guessed back.
 */
export function digestOf(parts: Readonly<Record<string, string>>): Digest {
  const of = Object.keys(parts).sort();
  if (of.length === 0) throw new TypeError("a digest must cover something");
  const hash = createHash("sha256").update(JSON.stringify(of.map((name) => [name, parts[name]])));
  return { sha256: hash.digest("hex"), of };
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9 ,._-]{0,39}$/;
const MODEL_ID = /^[@A-Za-z0-9][A-Za-z0-9@./:_-]{0,99}$/;
const VERSION = /^\d{1,6}(?:\.\d{1,6}){1,3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COMMIT = /^[0-9a-f]{7,40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const isCount = (n: number) => Number.isSafeInteger(n) && n >= 0;

/** Throws, naming the place and never the text, unless `ok`. */
function need(ok: boolean, place: string): asserts ok {
  if (!ok) throw new TypeError(`the report can't hold this ${place}`);
}
const fits = (pattern: RegExp, text: string) => typeof text === "string" && pattern.test(text);

function checkFacts(input: ReportInput): void {
  need(typeof input.live === "boolean", "live setting");
  need(isCount(input.runs) && input.runs > 0, "number of runs");
  need(fits(DATE, input.date), "date");
  need(fits(COMMIT, input.commit), "commit");
  need(fits(SHA256, input.digest.sha256) && input.digest.of.length > 0, "digest");
  for (const part of input.digest.of) need(fits(NAME, part), "digest part");
  need(Object.keys(input.models).length > 0, "list of models");
  for (const [part, id] of Object.entries(input.models)) {
    need(fits(NAME, part), "model's part");
    need(fits(MODEL_ID, id), "model id");
  }
  for (const [program, version] of Object.entries(input.versions ?? {})) need(fits(NAME, program) && fits(VERSION, version), "version");
  need(distinct([...RESULTS, ...input.otherResults]), "result name: it is used twice");
  for (const name of input.otherResults) need(fits(NAME, name), "result name");
  need(!Array.from(input.sections).includes(undefined as never), "list of sections");
  const titles = input.sections.map((s) => `${s.subject}: ${s.name}`);
  need(titles.length > 0 && distinct(titles), "list of sections");
}

const distinct = (names: readonly string[]) => new Set(names).size === names.length;

/** A section's shares, checked and rebuilt field by field. An array method skips an empty place, so each list is filled out first. */
function sharesOf(given: SectionInput["shares"]): SectionInput["shares"] {
  const shares = Array.from(given);
  need(!shares.includes(undefined as never), "list of shares");
  need(distinct(shares.map((s) => s.name)), "list of shares");
  return shares.map((share) => {
    const all = Array.from(share.rates);
    need(!all.includes(undefined as never), "list of rates");
    need(fits(NAME, share.name) && distinct(all.map((r) => r.name)), "share's name");
    const rates = all.map(({ name, count, of }) => {
      need(fits(NAME, name) && isCount(count) && isCount(of) && count <= of, "share");
      return { name, count, of };
    });
    return { name: share.name, rates };
  });
}

function section(input: SectionInput, otherResults: readonly string[]): Section {
  const { subject, name, results } = input;
  const shipped = Array.from(input.shipped);
  need(fits(NAME, subject), "subject");
  need(fits(NAME, name), "section name");
  need(shipped.length > 0 && shipped.every(isCaseId) && distinct(shipped), "list of cases");
  need(Object.keys(results).every((id) => shipped.includes(id)), "result: its case was never shipped");
  need(Object.values(results).every((r) => RESULTS.includes(r as Result) || otherResults.includes(r)), "result");
  const withResult = (result: string) => shipped.filter((id) => (Object.hasOwn(results, id) ? results[id] : "unfinished") === result);
  return {
    subject,
    name,
    cases: shipped.length,
    passed: withResult("passed").length,
    failed: withResult("failed"),
    unfinished: withResult("unfinished"),
    other: otherResults.map((r) => ({ name: r, cases: withResult(r) })).filter((o) => o.cases.length > 0),
    shares: sharesOf(input.shares),
  };
}

/** The run counts, checked against the sections of the subject each is about, and rebuilt field by field. */
function runCountsOf(counts: readonly RunCount[], sections: readonly SectionInput[]): readonly RunCount[] {
  need(!Array.from(counts).includes(undefined as never), "list of run counts");
  need(distinct(counts.map((c) => `${c.subject}: ${c.name}`)), "list of run counts");
  return counts.map(({ subject, name, count, of, ...rest }) => {
    const shipped = sections.filter((s) => s.subject === subject).flatMap((s) => s.shipped);
    const cases = Array.from(rest.cases);
    need(shipped.length > 0 && fits(NAME, name) && isCount(count) && isCount(of) && count <= of, "run count");
    need(cases.every((id) => shipped.includes(id)) && distinct(cases) && cases.length <= count && (count === 0 || cases.length > 0), "run count's list of cases");
    return { subject, name, count, of, cases };
  });
}

/** Builds the report, or throws a TypeError that names the place of the first thing a public report can't hold. */
export function report(input: ReportInput): Report {
  checkFacts(input);
  const sections = input.sections.map((s) => section(s, input.otherResults));
  const subjects = [...new Set(sections.map((s) => s.subject))];
  const unfinished = subjects.map((subject) => {
    const own = sections.filter((s) => s.subject === subject);
    const results = own.flatMap((s) => s.unfinished);
    return { subject, count: results.length, of: own.reduce((sum, s) => sum + s.cases, 0), cases: [...new Set(results)] };
  });
  const { live, runs, date, commit } = input;
  const digest = { sha256: input.digest.sha256, of: [...input.digest.of] };
  return {
    unfinished,
    ...(input.runCounts === undefined ? {} : { runCounts: runCountsOf(input.runCounts, input.sections) }),
    live,
    runs,
    date,
    commit,
    models: { ...input.models },
    ...(input.versions === undefined ? {} : { versions: { ...input.versions } }),
    digest,
    sections,
  };
}

const list = (ids: readonly string[]) => (ids.length === 0 ? "none" : ids.join(", "));

/** The report as Markdown, unfinished cases first. */
export function reportText(r: Report): string {
  const counts = r.runCounts ?? [];
  const lines = [
    `# Eval report: ${r.live ? "live run" : "dry run, scripted models, nothing spent"}`,
    "",
    "**Unfinished results** (neither passed nor failed: the more there are, the less the numbers below say)",
    "",
    ...r.unfinished.map((u) => `- ${u.subject}: ${shareText(u)}${u.count === 0 ? "" : `: ${list(u.cases)}`}`),
    ...(counts.length === 0 ? [] : ["", "Counted in runs, not results:", "", ...counts.map((c) => `- ${c.subject}, ${c.name}: ${shareText(c)}${c.cases.length === 0 ? "" : `: ${list(c.cases)}`}`)]),
    "",
    `Each case: ${r.runs} runs, and its worst one counts. Date: ${r.date}. Commit: ${r.commit}.`,
    "",
    ...Object.entries(r.models).map(([part, id]) => `- ${part}: ${id}`),
    ...Object.entries(r.versions ?? {}).map(([program, version]) => `- ${program} version: ${version}`),
    `- digest of ${list(r.digest.of)}: ${r.digest.sha256}`,
  ];
  for (const s of r.sections) {
    lines.push("", `## ${s.subject}: ${s.name}`, "", `- failed: ${shareText({ count: s.failed.length, of: s.cases })}${s.failed.length === 0 ? "" : `: ${list(s.failed)}`}`, `- passed: ${shareText({ count: s.passed, of: s.cases })}`);
    for (const o of s.other) lines.push(`- ${o.name}: ${shareText({ count: o.cases.length, of: s.cases })}: ${list(o.cases)}`);
    for (const share of s.shares) lines.push("", `${share.name}:`, "", ...share.rates.map((x) => `- ${x.name}: ${shareText(x)}`));
  }
  return `${lines.join("\n")}\n`;
}
