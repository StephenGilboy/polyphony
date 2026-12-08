// ACC-0003 (acceptance 4, security 1, 2 and 7; plan Approach 10): the nightly
// report's issue upkeep, planned purely from the open issues and each reader
// job's outputs. Only keys a finished run passed close an issue; a reader
// that couldn't run touches only its own outside issue; a person's issue is
// never edited.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BOT, marker, outsideMarker, planIssues, titleFor, type IssueAction, type OpenIssue, type ReaderOutcome } from "../src/issues.ts";
import { outputsOf, type Results } from "../src/results.ts";

const RUN = { url: "https://github.com/o/r/actions/runs/1" };
const KEY = "clean.form.0.form";

const finished = (reader: "voiceover" | "nvda", r: Partial<Results> = {}, extra: Partial<ReaderOutcome> = {}): ReaderOutcome => ({
  reader,
  result: "success",
  ...outputsOf({ complete: true, reader, passed: [], failed: [], outside: [], ...r }),
  artifactUrl: `https://github.com/o/r/actions/runs/1/artifacts/${reader}`,
  ...extra,
});
const ourIssue = (number: number, key: string, reader: "voiceover" | "nvda"): OpenIssue => ({ number, title: titleFor(key, reader), body: `${marker(key, reader)}\nfirst seen`, author: BOT });
const ourOutside = (number: number, reader: "voiceover" | "nvda"): OpenIssue => ({ number, title: `Screen readers could not run on ${reader === "voiceover" ? "VoiceOver" : "NVDA"}`, body: outsideMarker(reader), author: BOT });
const kinds = (a: readonly IssueAction[]) => a.map((x) => (x.kind === "open" ? `open ${x.title}` : `${x.kind} #${x.number}`));

describe("acceptance: one issue per failing scenario, updated while it fails, closed by a later green run", () => {
  it("given a new failure, then one issue is opened, titled for the scenario, linking the run and the transcript", () => {
    const { actions } = planIssues([], [finished("voiceover", { failed: [{ key: KEY, reader: "voiceover", cause: "sr:summary-unheard" }] }), finished("nvda", { passed: [KEY] })], RUN);
    expect(kinds(actions)).toEqual([`open ${titleFor(KEY, "voiceover")}`]);
    const open = actions[0];
    expect(open?.kind === "open" && open.title).toBe("Screen readers: clean /form sample 0, form errors fails on VoiceOver");
    expect(open?.body).toContain(marker(KEY, "voiceover"));
    expect(open?.body).toContain(RUN.url);
    expect(open?.body).toContain("https://github.com/o/r/actions/runs/1/artifacts/voiceover");
    expect(open?.body).toContain("sr:summary-unheard");
  });

  it("given a repeat failure, then the open issue gets a comment and no second issue is opened", () => {
    const { actions } = planIssues([ourIssue(7, KEY, "voiceover")], [finished("voiceover", { failed: [{ key: KEY, reader: "voiceover", cause: "sr:summary-unheard" }] }), finished("nvda")], RUN);
    expect(kinds(actions)).toEqual(["comment #7"]);
    expect(actions[0]?.body).toContain(RUN.url);
  });

  it("given a green run, then it closes the issue with a comment linking the run", () => {
    const { actions } = planIssues([ourIssue(7, KEY, "voiceover")], [finished("voiceover", { passed: [KEY] }), finished("nvda")], RUN);
    expect(kinds(actions)).toEqual(["close #7"]);
    expect(actions[0]?.body).toContain(RUN.url);
  });

  it("given only keys in passed close, then a key in neither list is left alone", () => {
    const { actions } = planIssues([ourIssue(7, KEY, "voiceover")], [finished("voiceover", { passed: ["clean.index.0.headings"] }), finished("nvda")], RUN);
    expect(actions).toEqual([]);
  });

  it("given the same key failing on one reader and passing on the other, then each reader's issue is its own", () => {
    const { actions } = planIssues([ourIssue(7, KEY, "voiceover"), ourIssue(8, KEY, "nvda")], [finished("voiceover", { failed: [{ key: KEY, reader: "voiceover", cause: "sr:order" }] }), finished("nvda", { passed: [KEY] })], RUN);
    expect(kinds(actions)).toEqual(["comment #7", "close #8"]);
  });
});

describe("acceptance: failures outside our pages", () => {
  it("given an outside failure, then only its own issue opens and no page issue is opened or closed", () => {
    const { actions } = planIssues([ourIssue(7, KEY, "nvda")], [finished("voiceover"), finished("nvda", { outside: [{ reader: "nvda", cause: "reader:not-started" }] })], RUN);
    expect(kinds(actions)).toEqual(["open Screen readers could not run on NVDA"]);
    expect(actions[0]?.body).toContain("reader:not-started");
    expect(actions[0]?.body).toContain(outsideMarker("nvda"));
  });

  it("given the outside issue open and a finished run with no outside cause and at least one key run, then it closes; with no key run, it stays", () => {
    expect(kinds(planIssues([ourOutside(9, "nvda")], [finished("voiceover"), finished("nvda", { passed: [KEY] })], RUN).actions)).toEqual(["close #9"]);
    expect(planIssues([ourOutside(9, "nvda")], [finished("voiceover"), finished("nvda")], RUN).actions).toEqual([]);
  });
});

describe("security: a run that never ran closes nothing (no false green)", () => {
  const couldNotRun = (result: string, outputs: Partial<ReaderOutcome> = {}): ReaderOutcome => ({ reader: "voiceover", result, ...outputs });
  const cases: [string, ReaderOutcome][] = [
    ["result failure with empty outputs", couldNotRun("failure", { passed: "", failed: "", outside: "" })],
    ["result cancelled with no outputs", couldNotRun("cancelled")],
    ["result skipped", couldNotRun("skipped")],
    ["result success with empty outputs", couldNotRun("success", { passed: "", failed: "", outside: "" })],
    ["result success with malformed outputs", couldNotRun("success", { passed: "[\"clean.index.0\"]", failed: "[]", outside: "[]" })],
    ["result success with a key in both lists", couldNotRun("success", { passed: JSON.stringify([KEY]), failed: JSON.stringify([{ key: KEY, reader: "voiceover", cause: "sr:order" }]), outside: "[]" })],
  ];
  for (const [name, outcome] of cases) {
    it(`given ${name}, then only the reader's outside issue is opened or commented on, naming the job's result, and nothing closes`, () => {
      const plan = planIssues([ourIssue(7, KEY, "voiceover")], [outcome, finished("nvda")], RUN);
      expect(kinds(plan.actions)).toEqual(["open Screen readers could not run on VoiceOver"]);
      expect(plan.actions[0]?.body).toContain(`job result: ${outcome.result}`);
      expect(plan.couldNotRun).toEqual(["voiceover"]);
      const withOutside = planIssues([ourIssue(7, KEY, "voiceover"), ourOutside(9, "voiceover")], [outcome, finished("nvda")], RUN);
      expect(kinds(withOutside.actions)).toEqual(["comment #9"]);
    });
  }

  it("given one reader that couldn't run and the other green, then only the green reader's issues close", () => {
    const plan = planIssues([ourIssue(7, KEY, "voiceover"), ourIssue(8, KEY, "nvda")], [{ reader: "voiceover", result: "failure" }, finished("nvda", { passed: [KEY] })], RUN);
    expect(kinds(plan.actions)).toEqual(["open Screen readers could not run on VoiceOver", "close #8"]);
  });

  it("given an issue a person opened with the same title, then it is neither commented on nor closed, and ours is opened beside it", () => {
    const person: OpenIssue = { number: 3, title: titleFor(KEY, "voiceover"), body: `${marker(KEY, "voiceover")} copied by hand`, author: "someone" };
    expect(kinds(planIssues([person], [finished("voiceover", { passed: [KEY] }), finished("nvda")], RUN).actions)).toEqual([]);
    expect(kinds(planIssues([person], [finished("voiceover", { failed: [{ key: KEY, reader: "voiceover", cause: "sr:order" }] }), finished("nvda")], RUN).actions)).toEqual([`open ${titleFor(KEY, "voiceover")}`]);
    // Our bot's issue without the marker is not ours either.
    const noMarker: OpenIssue = { number: 4, title: titleFor(KEY, "voiceover"), body: "no marker", author: BOT };
    expect(planIssues([noMarker], [finished("voiceover", { passed: [KEY] }), finished("nvda")], RUN).actions).toEqual([]);
  });

  it("given more writes than the cap, then at most 20 are planned and the last says how many were left", () => {
    const failed = Array.from({ length: 30 }, (_, i) => ({ key: `clean.p${i}.0.tab`, reader: "voiceover" as const, cause: "sr:order" }));
    const { actions } = planIssues([], [finished("voiceover", { failed }), finished("nvda")], RUN);
    expect(actions).toHaveLength(20);
    expect(actions.at(-1)?.body).toMatch(/11 more/);
  });
});

describe("security: the report loads issues.ts with no install", () => {
  it("given src/issues.ts and what it imports, copied alone to an empty folder, then plain node imports it (relative .ts imports only, erasable syntax only)", () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), "../src");
    const dir = mkdtempSync(join(tmpdir(), "issues-alone-"));
    try {
      const seen = new Set<string>();
      const copy = (file: string) => {
        if (seen.has(file)) return;
        seen.add(file);
        const text = readFileSync(join(src, file), "utf8");
        writeFileSync(join(dir, file), text);
        for (const m of text.matchAll(/from\s+"([^"]+)"/g)) {
          const spec = m[1] ?? "";
          expect(spec, `${file} imports ${spec}`).toMatch(/^\.\/[a-z-]+\.ts$/);
          copy(spec.slice(2));
        }
      };
      copy("issues.ts");
      for (const f of seen) expect(readFileSync(join(src, f), "utf8"), f).not.toMatch(/^\s*(export\s+)?(const\s+)?(enum|namespace)\s/m);
      writeFileSync(join(dir, "probe.mjs"), 'const m = await import("./issues.ts"); console.log(typeof m.planIssues);\n');
      const out = execFileSync(process.execPath, [join(dir, "probe.mjs")], { cwd: dir, encoding: "utf8" });
      expect(out.trim()).toBe("function");
      expect(readdirSync(dir)).not.toContain("node_modules");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
