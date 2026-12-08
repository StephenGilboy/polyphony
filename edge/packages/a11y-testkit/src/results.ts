// A screen-reader run's results, kept apart by cause (ACC-0003, acceptance 7,
// plan Approach 6), and the job outputs the nightly report reads. A file or
// an output that is missing, unfinished or malformed is refused, so the
// report counts that reader as "could not run" and closes nothing. Imports
// nothing, so the report job loads it with no install. Pure; no IO.

export type ScreenReader = "voiceover" | "nvda";
export const READERS: readonly ScreenReader[] = ["voiceover", "nvda"];

/** Why a reader couldn't hear our pages at all: never a page finding. */
export const OUTSIDE_CAUSES = ["reader:not-started", "reader:no-focus", "browser:not-started", "setup:failed", "image:unsupported"] as const;
export type OutsideCause = (typeof OUTSIDE_CAUSES)[number];

/** Why a page scenario failed: a named finding. */
export const PAGE_CAUSES = [
  "sr:missing-stop",
  "sr:extra-stop",
  "sr:order",
  "sr:role",
  "sr:name",
  "sr:summary-unheard",
  "sr:message-unheard",
  "sr:announce-count",
  "sr:announce-order",
  "sr:announce-unexpected",
  "sr:stream-timeout",
  "sr:fixture-mismatch",
  "sr:error",
  "transcript:secret-shape",
] as const;

/** `<site>.<slug>.<index>.<scenario>`, from our own registry. */
export const KEY = /^[a-z0-9-]+(\.[a-z0-9-]+){3}$/;

export interface Failed {
  readonly key: string;
  readonly reader: ScreenReader;
  readonly cause: string;
}

export interface Outside {
  readonly reader: ScreenReader;
  readonly cause: string;
}

export interface Results {
  readonly complete: true;
  readonly reader: ScreenReader;
  readonly passed: readonly string[];
  readonly failed: readonly Failed[];
  readonly outside: readonly Outside[];
}

export type Checked = { readonly ok: true; readonly results: Results } | { readonly ok: false; readonly reason: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isReader = (v: unknown): v is ScreenReader => v === "voiceover" || v === "nvda";

/** Checks a results.json (or outputs put back together). */
export function checkResults(x: unknown): Checked {
  const no = (reason: string): Checked => ({ ok: false, reason });
  if (!isObj(x)) return no("results must be an object");
  if (x["complete"] !== true) return no("results are not complete (the run did not finish)");
  const reader = x["reader"];
  if (!isReader(reader)) return no(`unknown reader ${JSON.stringify(reader)}`);
  const passed = x["passed"];
  const failed = x["failed"];
  const outside = x["outside"];
  if (!Array.isArray(passed) || !Array.isArray(failed) || !Array.isArray(outside)) return no("passed, failed and outside must be lists");
  for (const k of passed) if (typeof k !== "string" || !KEY.test(k)) return no(`passed key ${JSON.stringify(k)} is off the key pattern`);
  for (const f of failed) {
    if (!isObj(f) || typeof f["key"] !== "string" || !KEY.test(f["key"])) return no(`failed key ${JSON.stringify(isObj(f) ? f["key"] : f)} is off the key pattern`);
    if (f["reader"] !== reader) return no(`failed entry for ${String(f["key"])} names reader ${JSON.stringify(f["reader"])}, not ${reader}`);
    if (!(PAGE_CAUSES as readonly unknown[]).includes(f["cause"])) return no(`failed cause ${JSON.stringify(f["cause"])} is not a named one`);
    if (passed.includes(f["key"])) return no(`key ${f["key"]} is in both passed and failed`);
  }
  for (const o of outside) {
    if (!isObj(o) || o["reader"] !== reader) return no(`outside entry names reader ${JSON.stringify(isObj(o) ? o["reader"] : o)}, not ${reader}`);
    if (!(OUTSIDE_CAUSES as readonly unknown[]).includes(o["cause"])) return no(`outside cause ${JSON.stringify(o["cause"])} is not a named one`);
  }
  const results: Results = {
    complete: true,
    reader,
    passed: passed as string[],
    failed: (failed as Record<string, unknown>[]).map((f) => ({ key: String(f["key"]), reader, cause: String(f["cause"]) })),
    outside: (outside as Record<string, unknown>[]).map((o) => ({ reader, cause: String(o["cause"]) })),
  };
  return { ok: true, results };
}

/** Several packages' results for one reader, as one; any unfinished file spoils it. */
export function mergeResults(all: readonly unknown[]): Checked {
  if (all.length === 0) return { ok: false, reason: "no results file was written" };
  const checked = all.map(checkResults);
  const bad = checked.find((c) => !c.ok);
  if (bad && !bad.ok) return bad;
  const ok = checked.map((c) => (c.ok ? c.results : null)).filter((r): r is Results => r !== null);
  const reader = ok[0]?.reader;
  if (!reader || ok.some((r) => r.reader !== reader)) return { ok: false, reason: "results name different readers" };
  return checkResults({
    complete: true,
    reader,
    passed: ok.flatMap((r) => r.passed),
    failed: ok.flatMap((r) => r.failed),
    outside: ok.flatMap((r) => r.outside),
  });
}

export interface Outputs {
  readonly passed: string;
  readonly failed: string;
  readonly outside: string;
}

/** The three job outputs, one JSON line each. */
export function outputsOf(r: Results): Outputs {
  return { passed: JSON.stringify(r.passed), failed: JSON.stringify(r.failed), outside: JSON.stringify(r.outside) };
}

/** Job outputs back to results, checked again; any missing or malformed output refuses them. */
export function parseOutputs(reader: ScreenReader, o: Partial<Record<keyof Outputs, string | undefined>>): Checked {
  const parsed: Record<string, unknown> = {};
  for (const k of ["passed", "failed", "outside"] as const) {
    const v = o[k];
    if (typeof v !== "string" || v.trim() === "") return { ok: false, reason: `output ${k} is missing or empty` };
    try {
      parsed[k] = JSON.parse(v);
    } catch {
      return { ok: false, reason: `output ${k} is not JSON` };
    }
  }
  return checkResults({ complete: true, reader, ...parsed });
}

export interface TestOutcome {
  /** The keys one test covers. */
  readonly keys: readonly string[];
  readonly ok: boolean;
  /** Named page causes found. */
  readonly causes: readonly string[];
  /** Outside causes; a test with any is never a page result. */
  readonly outside: readonly string[];
}

/** One run's tests, classified: outside, failed (by cause), else passed; a key failed anywhere is failed only. */
export function buildResults(reader: ScreenReader, tests: readonly TestOutcome[]): Results {
  const failed: Failed[] = [];
  const outside: Outside[] = [];
  const failedKeys = new Set<string>();
  for (const t of tests) {
    if (t.outside.length > 0) {
      for (const cause of t.outside) if (!outside.some((o) => o.cause === cause)) outside.push({ reader, cause });
      continue;
    }
    if (t.ok) continue;
    const causes = [...new Set(t.causes)].filter((c) => (PAGE_CAUSES as readonly string[]).includes(c));
    for (const key of t.keys) {
      failedKeys.add(key);
      for (const cause of causes.length ? causes : ["sr:error"]) if (!failed.some((f) => f.key === key && f.cause === cause)) failed.push({ key, reader, cause });
    }
  }
  const passed: string[] = [];
  for (const t of tests) {
    if (!t.ok || t.outside.length > 0) continue;
    for (const key of t.keys) if (!failedKeys.has(key) && !passed.includes(key)) passed.push(key);
  }
  return { complete: true, reader, passed, failed, outside };
}
