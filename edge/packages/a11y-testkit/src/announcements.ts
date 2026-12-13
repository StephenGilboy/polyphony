// What a screen reader user hears, as data (D-121 layer 2, D-122): the
// recorder's announcements and the pure checks on them. No IO.

import { TESTKIT_HELP, type Finding } from "./findings.ts";

export type Politeness = "polite" | "assertive";

/** One phrase the virtual screen reader spoke. */
export interface Announcement {
  /** The phrase, without Guidepup's `polite: ` or `assertive: ` prefix. */
  readonly text: string;
  /** null for a phrase spoken because focus moved, not by a live region. */
  readonly politeness: Politeness | null;
  /** Fake-clock milliseconds since the recording started. */
  readonly at: number;
  /** A CSS path to the live region that spoke it, or null. */
  readonly region: string | null;
}

/** Splits Guidepup's raw phrase into its politeness and text. */
export function parsePhrase(raw: string): { text: string; politeness: Politeness | null } {
  const m = /^(polite|assertive): ([\s\S]*)$/.exec(raw);
  if (m && (m[1] === "polite" || m[1] === "assertive")) return { politeness: m[1], text: m[2] ?? "" };
  return { politeness: null, text: raw };
}

/** Collapses whitespace so a phrase and a page's text compare as a reader hears them. */
export function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Where a finding about a recording points. */
export interface RecordingWhere {
  readonly page: string;
  readonly mode: string;
}

const D122 = "requirements/decisions/D-0122-the-chat-speaks-well-to-a-screen-reader.md";

function finding(where: RecordingWhere, rule: string, selector: string, message: string, help = D122): Finding {
  return { check: "chat", page: where.page, mode: where.mode, rule, selector, help, message };
}

const live = (rec: readonly Announcement[]) => rec.filter((a) => a.politeness !== null);

/** `text` is spoken live exactly once. */
export function once(rec: readonly Announcement[], text: string, where: RecordingWhere, rule = "once"): Finding[] {
  const n = live(rec).filter((a) => normalise(a.text) === normalise(text)).length;
  if (n === 1) return [];
  return [finding(where, rule, text, n === 0 ? `"${text}" was never announced` : `"${text}" was announced ${n} times, not once`)];
}

/** The texts are spoken live in this order (each at its first occurrence). */
export function inOrder(rec: readonly Announcement[], texts: readonly string[], where: RecordingWhere): Finding[] {
  const spoken = live(rec).map((a) => normalise(a.text));
  let from = 0;
  for (const t of texts) {
    const i = spoken.indexOf(normalise(t), from);
    if (i === -1) return [finding(where, "order", t, `"${t}" was not announced after the ones before it (${texts.join(" / ")})`)];
    from = i + 1;
  }
  return [];
}

/**
 * No two live announcements closer together than `ms`. A region that speaks
 * twice within `ms` is named (the chatter); two different regions too close
 * together are named by the later one's region, unless either is already
 * named as a chatter, which explains it.
 */
export function notMoreOftenThan(rec: readonly Announcement[], ms: number, where: RecordingWhere): Finding[] {
  const spoken = [...live(rec)].sort((x, y) => x.at - y.at);
  const regionOf = (a: Announcement) => a.region ?? "(unknown region)";
  const chatters = new Map<string, [Announcement, Announcement]>();
  const lastBy = new Map<string, Announcement>();
  for (const a of spoken) {
    const r = regionOf(a);
    const prev = lastBy.get(r);
    if (prev && a.at - prev.at < ms && !chatters.has(r)) chatters.set(r, [prev, a]);
    lastBy.set(r, a);
  }
  const out: Finding[] = [];
  for (const [r, [a, b]] of chatters) out.push(finding(where, "too-often", r, `${r} spoke "${b.text}" ${b.at - a.at} ms after "${a.text}"; nothing may be announced more often than once every ${ms} ms`));
  const crossed = new Set<string>();
  for (let i = 1; i < spoken.length; i++) {
    const a = spoken[i - 1], b = spoken[i];
    if (!a || !b || b.at - a.at >= ms) continue;
    const ra = regionOf(a), rb = regionOf(b);
    if (ra === rb || chatters.has(ra) || chatters.has(rb) || crossed.has(rb)) continue;
    crossed.add(rb);
    out.push(finding(where, "too-often", rb, `${rb} spoke "${b.text}" ${b.at - a.at} ms after ${ra} spoke "${a.text}"; nothing may be announced more often than once every ${ms} ms`));
  }
  return out;
}

/** What a chat's answer must sound like (D-122). */
export interface ChatExpectation {
  readonly tools: readonly string[];
  readonly paragraphs: readonly string[];
}

export const ANSWERING = "Answering";
export const ANSWER_COMPLETE = "Answer complete";
export const ONE_SECOND = 1000;

/**
 * D-122 on a recording of one answer: "Answering" first and once; each Tool
 * line once; each paragraph once and whole; "Answer complete" last and once;
 * nothing more often than once a second; nothing else.
 */
export function checkChat(rec: readonly Announcement[], expect: ChatExpectation, where: RecordingWhere): Finding[] {
  const out: Finding[] = [];
  const spoken = live(rec);
  const texts = spoken.map((a) => normalise(a.text));
  const first = texts[0];
  out.push(...once(rec, ANSWERING, where, "answering"));
  if (first !== undefined && first !== ANSWERING && texts.includes(ANSWERING)) out.push(finding(where, "answering", ANSWERING, `"${ANSWERING}" must be the first announcement; "${first}" came before it`));
  for (const tool of expect.tools) out.push(...once(rec, tool, where, "tool"));
  for (const p of expect.paragraphs) out.push(...once(rec, p, where, "paragraph"));
  out.push(...once(rec, ANSWER_COMPLETE, where, "complete"));
  const last = texts.at(-1);
  if (last !== undefined && last !== ANSWER_COMPLETE && texts.includes(ANSWER_COMPLETE)) out.push(finding(where, "complete", ANSWER_COMPLETE, `"${ANSWER_COMPLETE}" must be the last announcement; "${last}" came after it`));
  const known = new Set([ANSWERING, ANSWER_COMPLETE, ...expect.tools, ...expect.paragraphs].map(normalise));
  const partials = new Set<string>();
  const strays = new Set<string>();
  for (const a of spoken) {
    const t = normalise(a.text);
    if (known.has(t)) continue;
    const region = a.region ?? "(unknown region)";
    if (t !== "" && expect.paragraphs.some((p) => normalise(p).includes(t))) {
      if (!partials.has(region)) out.push(finding(where, "partial", region, `${region} spoke part of a paragraph ("${t}"); a paragraph is announced once it is complete`));
      partials.add(region);
    } else if (!strays.has(region)) {
      out.push(finding(where, "unexpected", region, `${region} spoke "${t}", which is not part of the answer`));
      strays.add(region);
    }
  }
  out.push(...notMoreOftenThan(rec, ONE_SECOND, where));
  return out;
}

/** The help link for the testkit's own recorder findings. */
export const RECORDER_HELP = TESTKIT_HELP;
