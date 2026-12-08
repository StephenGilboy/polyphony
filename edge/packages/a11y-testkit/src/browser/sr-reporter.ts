// The screen-reader run's results file (ACC-0003, plan Approach 6): each
// test's keys, kept apart by cause, written once when the run ends. A run that
// was interrupted or timed out writes nothing, so the outputs step finds no
// finished file and the nightly report counts the reader as "could not run".
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";
import { buildResults, OUTSIDE_CAUSES, type ScreenReader, type TestOutcome } from "../results.ts";

export const KEYS = "sr-keys";
export const RESULT = "sr-result";
export const OUTSIDE = "sr-outside";

const BROWSER_FAILED = /browserType\.launch|Failed to launch|Executable doesn't exist|Target page, context or browser has been closed/;

export default class ScreenReaderReporter implements Reporter {
  readonly #reader: ScreenReader;
  readonly #out: string;
  readonly #tests: TestOutcome[] = [];

  constructor(options: { reader: ScreenReader; out: string }) {
    this.#reader = options.reader;
    this.#out = options.out;
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const ann = [...test.annotations, ...result.annotations];
    const declared = ann.find((a) => a.type === KEYS)?.description;
    if (!declared) return;
    const keys = JSON.parse(declared) as string[];
    const outside = ann.filter((a) => a.type === OUTSIDE).map((a) => a.description ?? "").filter((c) => (OUTSIDE_CAUSES as readonly string[]).includes(c));
    if (outside.length === 0 && result.status !== "passed" && !ann.some((a) => a.type === RESULT) && BROWSER_FAILED.test(result.errors.map((e) => e.message ?? "").join("\n"))) outside.push("browser:not-started");
    if (outside.length > 0) {
      this.#tests.push({ keys, ok: false, causes: [], outside });
      return;
    }
    for (const key of keys) {
      const r = ann.filter((a) => a.type === RESULT).map((a) => JSON.parse(a.description ?? "{}") as { key?: string; causes?: string[] }).find((x) => x.key === key);
      if (r) this.#tests.push({ keys: [key], ok: (r.causes ?? []).length === 0, causes: r.causes ?? [], outside: [] });
      else this.#tests.push({ keys: [key], ok: false, causes: ["sr:error"], outside: [] });
    }
  }

  onEnd(result: FullResult): void {
    if (result.status !== "passed" && result.status !== "failed") return;
    mkdirSync(this.#out, { recursive: true });
    writeFileSync(join(this.#out, "results.json"), `${JSON.stringify(buildResults(this.#reader, this.#tests), null, 2)}\n`);
  }

  printsToStdio(): boolean {
    return false;
  }
}
