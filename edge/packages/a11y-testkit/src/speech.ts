// What a screen reader said on a walk, held to the stops the page declares
// (ACC-0003, acceptance 5): role and name of each stop, and their order, never
// the exact wording. The same functions judge VoiceOver, NVDA and the virtual
// reader, so a real difference shows as a finding on the reader that differs.
// Pure; no IO.

import { findingKey, findingName, type Finding } from "./findings.ts";
import type { ReaderId, Vocab } from "./speech-vocab.ts";

/** One stop a walk expects: from the page's accessibility tree, or written by hand. */
export interface Stop {
  readonly role: string;
  readonly level?: number;
  readonly name: string;
}

export type Walk = "headings" | "landmarks" | "tab";

export interface WalkWhere {
  readonly reader: ReaderId;
  readonly walk: Walk;
  readonly page: string;
  readonly mode: string;
}

export const SR_HELP = "development/backlog/stories/ACC-0003-real-screen-readers.md";
const WALK_WORDS: Readonly<Record<Walk, string>> = { headings: "heading walk", landmarks: "landmark walk", tab: "Tab walk" };
const LABELS: Readonly<Record<ReaderId, string>> = { voiceover: "VoiceOver", nvda: "NVDA", virtual: "the virtual reader" };

/** Case folded, punctuation a reader adds removed, whitespace collapsed; "@" and a dot inside a word as a reader says them ("at", "dot"). */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/@/g, " at ")
    .replace(/([a-z0-9])\.(?=[a-z0-9])/g, "$1 dot ")
    .replace(/[‘’]/g, "'")
    .replace(/[.,:;!?"()[\]{}“”…]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const hasWords = (haystack: string, words: string): boolean => words === "" || ` ${haystack} `.includes(` ${words} `);

function clean(phrase: string, vocab: Vocab): string {
  let p = phrase;
  for (const re of vocab.noise) p = p.replace(re, " ");
  return fold(p);
}

/** How one phrase relates to one stop: the same stop, the right name with another role (or level), the right role with another name, or neither. */
export function matchesStop(phrase: string, stop: Stop, vocab: Vocab): "match" | "role" | "name" | "none" {
  const p = clean(phrase, vocab);
  const words = vocab.roles[stop.role];
  let role = words === undefined ? true : words.some((w) => hasWords(p, w));
  if (role && stop.level !== undefined) {
    const level = /\blevel (\d)\b/.exec(p);
    role = level !== null && Number(level[1]) === stop.level;
  }
  const name = hasWords(p, fold(stop.name));
  if (role && name) return "match";
  if (name && stop.name !== "") return "role";
  if (role && words !== undefined) return "name";
  return "none";
}

const isEnd = (phrase: string, vocab: Vocab) => vocab.end.some((re) => re.test(fold(phrase)));

function finding(where: WalkWhere, rule: string, index: number, message: string): Finding {
  return { check: "sr", page: where.page, mode: where.mode, rule, selector: `${where.walk}[${index}]`, help: SR_HELP, message: `${LABELS[where.reader]}, ${WALK_WORDS[where.walk]}: ${message}` };
}

const describeStop = (s: Stop) => `${s.role}${s.level !== undefined ? ` level ${s.level}` : ""}${s.name ? ` "${s.name}"` : ""}`;

/**
 * Compares the phrases a walk heard with the stops expected, in order.
 * `arrival` is what the reader said on reaching the page: it counts for a
 * stop it matches and is ignored otherwise (the walk may start inside the
 * first stop); `startsInFirst` says the page has nothing before the first
 * stop, so arriving is reaching it. Findings: sr:missing-stop, sr:extra-stop, sr:order, sr:role,
 * sr:name, each with the reader, the walk, the index and the phrase heard.
 */
export function compareStops(expected: readonly Stop[], heard: readonly string[], vocab: Vocab, where: WalkWhere, opts: { arrival?: string; startsInFirst?: boolean } = {}): Finding[] {
  const phrases = heard.filter((p) => !isEnd(p, vocab) && !vocab.notStops.some((re) => re.test(fold(p))));
  const assigned: (number | null)[] = phrases.map(() => null);
  const taken = new Set<number>();
  // Pass 1: each phrase to the first unclaimed stop it matches, looking from
  // just after the last stop claimed, then from the start (a stop heard late).
  let next = 0;
  if (opts.arrival !== undefined && !isEnd(opts.arrival, vocab)) {
    const k = expected.findIndex((s) => matchesStop(opts.arrival ?? "", s, vocab) === "match");
    if (k === 0) {
      taken.add(0);
      next = 1;
    }
  }
  phrases.forEach((p, j) => {
    const order = [...expected.keys()].filter((k) => k >= next).concat([...expected.keys()].filter((k) => k < next));
    const k = order.find((i) => !taken.has(i) && matchesStop(p, expected[i] as Stop, vocab) === "match");
    if (k !== undefined) {
      assigned[j] = k;
      taken.add(k);
      next = k + 1;
    }
  });
  const out: { index: number; f: Finding }[] = [];
  // Order: a stop heard after one that comes later on the page.
  let highest = -1;
  phrases.forEach((p, j) => {
    const k = assigned[j];
    if (k === null || k === undefined) return;
    if (k < highest) out.push({ index: k, f: finding(where, "order", k, `${describeStop(expected[k] as Stop)} was heard after a stop that comes later on the page ("${p}")`) });
    highest = Math.max(highest, k);
  });
  // Pass 2: phrases that matched nothing.
  phrases.forEach((p, j) => {
    if (assigned[j] !== null) return;
    const free = [...expected.keys()].filter((k) => !taken.has(k));
    const byName = free.find((k) => matchesStop(p, expected[k] as Stop, vocab) === "role");
    if (byName !== undefined) {
      taken.add(byName);
      out.push({ index: byName, f: finding(where, "role", byName, `expected ${describeStop(expected[byName] as Stop)}, heard "${p}"`) });
      return;
    }
    const nextFree = free[0];
    if (nextFree !== undefined && matchesStop(p, expected[nextFree] as Stop, vocab) === "name") {
      taken.add(nextFree);
      out.push({ index: nextFree, f: finding(where, "name", nextFree, `expected ${describeStop(expected[nextFree] as Stop)}, heard "${p}"`) });
      return;
    }
    out.push({ index: j, f: finding(where, "extra-stop", j, `heard "${p}", which is no stop the page declares`) });
  });
  for (const k of expected.keys()) {
    // Nothing on the page comes before the first stop, so the walk may start
    // inside it, where "next" can't reach it: arriving is reaching it.
    if (k === 0 && opts.startsInFirst) continue;
    if (!taken.has(k)) out.push({ index: k, f: finding(where, "missing-stop", k, `${describeStop(expected[k] as Stop)} was never heard (heard: ${phrases.map((p) => `"${p}"`).join(", ") || "nothing"})`) });
  }
  return out.sort((a, b) => a.index - b.index).map((x) => x.f);
}

// -------------------------------------------------------------- the form

export interface FormHeard {
  /** What the reader said between submit and quiet. */
  readonly afterSubmit: readonly string[];
  /** The error summary's accessible name, or "" when there is none. */
  readonly summary: string;
  /** Each refused field: its message and what reaching it spoke. */
  readonly fields: readonly { readonly selector: string; readonly message: string; readonly heard: string }[];
}

/** D-123 heard on a real reader: the summary's name after submit, each field's message on reaching it. */
export function checkFormHeard(form: FormHeard, where: Omit<WalkWhere, "walk"> & { walk?: Walk }): Finding[] {
  const label = LABELS[where.reader];
  const f = (rule: string, selector: string, message: string): Finding => ({ check: "sr", page: where.page, mode: where.mode, rule, selector, help: SR_HELP, message: `${label}, form: ${message}` });
  const out: Finding[] = [];
  const after = fold(form.afterSubmit.join(" "));
  if (form.summary === "" || !hasWords(after, fold(form.summary))) out.push(f("summary-unheard", form.summary || "(no summary)", `after submit, "${form.summary}" was not heard (heard: ${form.afterSubmit.map((p) => `"${p}"`).join(", ") || "nothing"})`));
  for (const x of form.fields) {
    if (x.message === "" || !hasWords(fold(x.heard), fold(x.message))) out.push(f("message-unheard", x.selector, `reaching ${x.selector} did not speak "${x.message}" (heard "${x.heard}")`));
  }
  return out;
}

// -------------------------------------------------- defect fixtures' check

/**
 * Whether a defect fixture found what it must and nothing else: each `must`
 * entry (a findingKey, or a finding name where the selector varies) needs a
 * finding, and each finding needs a `must` entry or its name in `may`. The
 * mismatches, named; [] when it is exact.
 */
export function defectMismatches(findings: readonly Finding[], must: readonly string[], may: readonly string[]): string[] {
  const hit = (f: Finding, e: string) => findingKey(f) === e || findingName(f) === e;
  const out: string[] = [];
  for (const e of must) if (!findings.some((f) => hit(f, e))) out.push(`missing: ${e}`);
  for (const f of findings) if (!must.some((e) => hit(f, e)) && !may.includes(findingName(f))) out.push(`unexpected: ${findingKey(f)}`);
  return out;
}

// ------------------------------------------- two tries at one walk

/**
 * Of two tries at a walk the reader ended early, whether the first counts:
 * the one with fewer findings; with as many, the one that reached more stops
 * (fewer sr:missing-stop), since a stop heard under another name is evidence
 * the reader got there and a stop never heard may only be a stalled reader;
 * with the same again, the second. Each try is held to the same stops, so a
 * stop missing from both is still found.
 */
export function keepFirstTry(first: readonly Finding[], second: readonly Finding[]): boolean {
  if (first.length !== second.length) return first.length < second.length;
  const missing = (fs: readonly Finding[]) => fs.filter((f) => f.rule === "missing-stop").length;
  return missing(first) < missing(second);
}
