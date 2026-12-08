// ACC-0003 (acceptance 7, plan Approach 6): the screen-reader reporter decides
// outside cause versus page finding for each test, and writes results.json
// only for a run that finished. Fed TestCase and TestResult stubs.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FullResult, TestCase, TestResult } from "@playwright/test/reporter";
import { afterEach, describe, expect, it } from "vitest";
import { checkResults } from "../src/results.ts";
import ScreenReaderReporter, { KEYS, OUTSIDE, RESULT } from "../src/browser/sr-reporter.ts";

type Ann = { type: string; description?: string };

const testCase = (keys: string[]): TestCase => ({ annotations: [{ type: KEYS, description: JSON.stringify(keys) }] }) as unknown as TestCase;
const result = (status: TestResult["status"], annotations: Ann[] = [], errors: string[] = []): TestResult =>
  ({ status, annotations, errors: errors.map((message) => ({ message })) }) as unknown as TestResult;
const recorded = (key: string, causes: string[]): Ann => ({ type: RESULT, description: JSON.stringify({ key, causes }) });
const end = (status: FullResult["status"]): FullResult => ({ status }) as FullResult;

describe("ScreenReaderReporter", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  function reporter(): { r: ScreenReaderReporter; file: string } {
    dir = mkdtempSync(join(tmpdir(), "sr-reporter-"));
    const out = join(dir, "out");
    return { r: new ScreenReaderReporter({ reader: "nvda", out }), file: join(out, "results.json") };
  }

  const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

  it("given recorded keys, then a key with no cause passes, one with causes fails with them, and a declared key with no result fails as sr:error", () => {
    const { r, file } = reporter();
    r.onTestEnd(testCase(["clean.index.0.headings", "clean.index.0.landmarks", "clean.index.0.tab"]), result("failed", [recorded("clean.index.0.headings", []), recorded("clean.index.0.landmarks", ["sr:order"])]));
    r.onTestEnd(testCase(["clean.form.0.form"]), result("failed", [recorded("clean.form.0.form", ["transcript:secret-shape"])]));
    r.onEnd(end("failed"));
    const written = read(file);
    expect(checkResults(written).ok).toBe(true);
    expect(written).toEqual({
      complete: true,
      reader: "nvda",
      passed: ["clean.index.0.headings"],
      failed: [
        { key: "clean.index.0.landmarks", reader: "nvda", cause: "sr:order" },
        { key: "clean.index.0.tab", reader: "nvda", cause: "sr:error" },
        { key: "clean.form.0.form", reader: "nvda", cause: "transcript:secret-shape" },
      ],
      outside: [],
    });
  });

  it("given an outside annotation, then the test is an outside cause only, never a page finding, and an unnamed outside cause is dropped", () => {
    const { r, file } = reporter();
    r.onTestEnd(testCase(["clean.chat.0.chat"]), result("failed", [{ type: OUTSIDE, description: "reader:no-focus" }, recorded("clean.chat.0.chat", ["sr:announce-count"])]));
    r.onTestEnd(testCase(["clean.form.0.form"]), result("failed", [{ type: OUTSIDE, description: "weather" }]));
    r.onEnd(end("failed"));
    expect(read(file)).toMatchObject({ passed: [], failed: [{ key: "clean.form.0.form", cause: "sr:error" }], outside: [{ reader: "nvda", cause: "reader:no-focus" }] });
  });

  it("given a browser that would not launch and no result recorded, then it is browser:not-started; given the same error after a result, then the result stands", () => {
    const { r, file } = reporter();
    r.onTestEnd(testCase(["clean.index.0.tab"]), result("failed", [], ["browserType.launch: Executable doesn't exist at /x"]));
    r.onTestEnd(testCase(["clean.form.0.form"]), result("failed", [recorded("clean.form.0.form", ["sr:summary-unheard"])], ["Target page, context or browser has been closed"]));
    r.onEnd(end("failed"));
    expect(read(file)).toMatchObject({ failed: [{ key: "clean.form.0.form", cause: "sr:summary-unheard" }], outside: [{ cause: "browser:not-started" }] });
  });

  it("given a test with no declared keys, then it is not counted", () => {
    const { r, file } = reporter();
    r.onTestEnd({ annotations: [] } as unknown as TestCase, result("failed"));
    r.onEnd(end("passed"));
    expect(read(file)).toMatchObject({ passed: [], failed: [], outside: [] });
  });

  it("given a run that was interrupted or timed out, then no results file is written", () => {
    for (const status of ["interrupted", "timedout"] as const) {
      const { r, file } = reporter();
      r.onTestEnd(testCase(["clean.index.0.headings"]), result("passed", [recorded("clean.index.0.headings", [])]));
      r.onEnd(end(status));
      expect(existsSync(file), status).toBe(false);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
