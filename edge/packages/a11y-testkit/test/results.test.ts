// ACC-0003 (acceptance 7, plan Approach 6): each run's results, kept apart by
// cause, and the job outputs the nightly report reads. A results file that is
// missing, unfinished or malformed gives no outputs at all, so the report
// counts that reader as "could not run" and closes nothing.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildResults, checkResults, mergeResults, OUTSIDE_CAUSES, outputsOf, parseOutputs, type Results } from "../src/results.ts";

const GOOD: Results = {
  complete: true,
  reader: "voiceover",
  passed: ["clean.index.0.headings", "clean.chat.0.chat"],
  failed: [{ key: "clean.form.0.form", reader: "voiceover", cause: "sr:summary-unheard" }],
  outside: [],
};

describe("checkResults", () => {
  it("given a finished results file, then it is accepted", () => {
    expect(checkResults(GOOD)).toEqual({ ok: true, results: GOOD });
  });

  it("given complete absent, a key off the pattern, a key in both lists, an unknown cause or another reader, then it is refused with a reason", () => {
    const bad: [unknown, RegExp][] = [
      [{ ...GOOD, complete: undefined }, /complete/],
      [{ ...GOOD, passed: ["clean.index.0"] }, /key/],
      [{ ...GOOD, passed: ["Clean.Index.0.headings"] }, /key/],
      [{ ...GOOD, passed: ["clean.index.0.headings", "x.y.0.z", "clean.index.0.headings; rm -rf /"] }, /key/],
      [{ ...GOOD, passed: [...GOOD.passed, "clean.form.0.form"] }, /both/],
      [{ ...GOOD, failed: [{ key: "clean.form.0.form", reader: "voiceover", cause: "sr:made-up" }] }, /cause/],
      [{ ...GOOD, outside: [{ reader: "voiceover", cause: "reader:bored" }] }, /cause/],
      [{ ...GOOD, failed: [{ key: "clean.form.0.form", reader: "nvda", cause: "sr:summary-unheard" }] }, /reader/],
      [{ ...GOOD, reader: "jaws" }, /reader/],
      [null, /object/],
      ["{}", /object/],
    ];
    for (const [x, re] of bad) {
      const r = checkResults(x);
      expect(r.ok, JSON.stringify(x)).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(re);
    }
  });

  it("given the outside causes, then they are exactly the named ones", () => {
    expect([...OUTSIDE_CAUSES].sort()).toEqual(["browser:not-started", "image:unsupported", "reader:no-focus", "reader:not-started", "setup:failed"]);
  });
});

describe("outputs", () => {
  it("given results, then the outputs round-trip through parseOutputs", () => {
    const out = outputsOf(GOOD);
    expect(Object.keys(out).sort()).toEqual(["failed", "outside", "passed"]);
    expect(parseOutputs("voiceover", out)).toEqual({ ok: true, results: GOOD });
  });

  it("given empty or malformed outputs, then parseOutputs refuses them", () => {
    expect(parseOutputs("nvda", {}).ok).toBe(false);
    expect(parseOutputs("nvda", { passed: "", failed: "", outside: "" }).ok).toBe(false);
    expect(parseOutputs("nvda", { passed: "not json", failed: "[]", outside: "[]" }).ok).toBe(false);
    expect(parseOutputs("nvda", { passed: '["a.b.0.c"]', failed: '[{"key":"a.b.0.c","reader":"nvda","cause":"sr:order"}]', outside: "[]" }).ok).toBe(false);
  });

  it("given two packages' results for one reader, then they merge, and one unfinished file spoils the merge", () => {
    const other: Results = { complete: true, reader: "voiceover", passed: ["overture.index.0.headings"], failed: [], outside: [] };
    const merged = mergeResults([GOOD, other]);
    expect(merged.ok && merged.results.passed).toEqual([...GOOD.passed, "overture.index.0.headings"]);
    expect(mergeResults([GOOD, { ...other, complete: false }]).ok).toBe(false);
    expect(mergeResults([]).ok).toBe(false);
  });
});

describe("the outputs step (scripts/outputs.mjs)", () => {
  const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "../scripts/outputs.mjs");
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function run(files: Record<string, string>): { output: string; summary: string; status: number } {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), "outputs-"));
    const results = join(dir, "screen-readers", "voiceover");
    mkdirSync(results, { recursive: true });
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(results, name)), { recursive: true });
      writeFileSync(join(results, name), text);
    }
    const output = join(dir, "output.txt");
    const summary = join(dir, "summary.md");
    writeFileSync(output, "");
    writeFileSync(summary, "");
    let status = 0;
    try {
      execFileSync(process.execPath, [SCRIPT, "voiceover", join(dir, "screen-readers")], { env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary }, stdio: "pipe" });
    } catch (e) {
      status = (e as { status?: number }).status ?? -1;
    }
    return { output: readFileSync(output, "utf8"), summary: existsSync(summary) ? readFileSync(summary, "utf8") : "", status };
  }

  it("given a transcript with a credential shape and nothing else wrong, then the step fails, and still writes its outputs for the nightly report", () => {
    const secret: Results = { complete: true, reader: "voiceover", passed: ["clean.index.0.headings"], failed: [{ key: "clean.index.0.tab", reader: "voiceover", cause: "transcript:secret-shape" }], outside: [] };
    const { output, summary, status } = run({ "a11y-testkit/results.json": JSON.stringify(secret) });
    expect(status).not.toBe(0);
    expect(output).toMatch(/^failed=\[\{"key":"clean\.index\.0\.tab","reader":"voiceover","cause":"transcript:secret-shape"\}\]$/m);
    expect(output).toMatch(/^passed=\["clean\.index\.0\.headings"\]$/m);
    expect(summary).toMatch(/transcript:secret-shape/);
  });

  it("given any page finding, then the step fails; given every key passed, then it succeeds; given only outside causes, then it succeeds and the outside causes stay apart", () => {
    expect(run({ "a11y-testkit/results.json": JSON.stringify(GOOD) }).status).not.toBe(0);
    expect(run({ "a11y-testkit/results.json": JSON.stringify({ ...GOOD, failed: [] }) }).status).toBe(0);
    const outside = run({ "a11y-testkit/results.json": JSON.stringify({ ...GOOD, failed: [], outside: [{ reader: "voiceover", cause: "reader:not-started" }] }) });
    expect(outside.status).toBe(0);
    expect(outside.output).toMatch(/^failed=\[\]$/m);
    expect(outside.output).toMatch(/^outside=\[\{"reader":"voiceover","cause":"reader:not-started"\}\]$/m);
  });

  it("given a finished results file, then it writes passed, failed and outside, and a summary with both sections", () => {
    const { output, summary } = run({ "a11y-testkit/results.json": JSON.stringify(GOOD) });
    expect(output).toMatch(/^passed=\[/m);
    expect(output).toMatch(/^failed=\[/m);
    expect(output).toMatch(/^outside=\[\]$/m);
    expect(summary).toMatch(/Page findings/);
    expect(summary).toMatch(/Could not run \(outside our pages\)/);
  });

  it("given a missing file, complete absent, a key off the pattern, a key in both lists or an unknown cause, then it writes no outputs and says why", () => {
    const cases: Record<string, string>[] = [
      {},
      { "a11y-testkit/results.json": JSON.stringify({ ...GOOD, complete: undefined }) },
      { "a11y-testkit/results.json": JSON.stringify({ ...GOOD, passed: ["no"] }) },
      { "a11y-testkit/results.json": JSON.stringify({ ...GOOD, passed: [...GOOD.passed, "clean.form.0.form"] }) },
      { "a11y-testkit/results.json": JSON.stringify({ ...GOOD, outside: [{ reader: "voiceover", cause: "weather" }] }) },
      { "a11y-testkit/results.json": "{ not json" },
    ];
    for (const files of cases) {
      const { output, summary } = run(files);
      expect(output, JSON.stringify(files)).toBe("");
      expect(summary).toMatch(/could not run|no outputs/i);
    }
  });
});

describe("buildResults: kept apart by cause", () => {
  it("given a test that passed, one with page findings and one whose reader wouldn't start twice, then they land in passed, failed and outside, never mixed", () => {
    const r = buildResults("nvda", [
      { keys: ["clean.index.0.headings", "clean.index.0.landmarks"], ok: true, causes: [], outside: [] },
      { keys: ["clean.form.0.form"], ok: false, causes: ["sr:summary-unheard", "sr:summary-unheard"], outside: [] },
      { keys: ["clean.chat.0.chat"], ok: false, causes: [], outside: ["reader:not-started"] },
    ]);
    expect(r).toEqual({
      complete: true,
      reader: "nvda",
      passed: ["clean.index.0.headings", "clean.index.0.landmarks"],
      failed: [{ key: "clean.form.0.form", reader: "nvda", cause: "sr:summary-unheard" }],
      outside: [{ reader: "nvda", cause: "reader:not-started" }],
    });
  });

  it("given a test that failed with no named cause, then it is failed as an unknown error, never passed", () => {
    const r = buildResults("voiceover", [{ keys: ["clean.index.0.tab"], ok: false, causes: [], outside: [] }]);
    expect(r.failed).toEqual([{ key: "clean.index.0.tab", reader: "voiceover", cause: "sr:error" }]);
    expect(r.passed).toEqual([]);
  });

  it("given one key in a passing and a failing test, then it is failed only", () => {
    const r = buildResults("voiceover", [
      { keys: ["clean.index.0.tab"], ok: true, causes: [], outside: [] },
      { keys: ["clean.index.0.tab"], ok: false, causes: ["sr:order"], outside: [] },
    ]);
    expect(r.passed).toEqual([]);
    expect(checkResults(r).ok).toBe(true);
  });
});
