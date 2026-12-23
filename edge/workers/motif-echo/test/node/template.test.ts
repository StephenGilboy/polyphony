// The Motif template (development/templates/motif) doesn't drift from Echo:
// rendered for echo, its generic files equal Echo's, and the rendered
// Worker typechecks and passes the domain-import check (MOT-0001).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { namesFor, render } from "../../../../../development/templates/motif/new-motif.mjs";

const echo = resolve(import.meta.dirname, "..", "..");
const edge = resolve(echo, "..", "..");
const repo = resolve(edge, "..");

// The files every Motif shares, which only the Motif's names change.
const GENERIC = [
  "package.json",
  "tsconfig.json",
  "vitest.config.ts",
  "wrangler.jsonc",
  "src/index.ts",
  "src/shell/motif.ts",
  "src/shell/cloudflare-workers.d.ts",
  "src/domain/call.ts",
  "src/domain/config.ts",
  "test/helpers.ts",
  "test/config.test.ts",
  "test/env/local.test.ts",
  "test/env/production.test.ts",
  "test/node/bundle.test.ts",
];

// Rendered beside Echo, so its tsconfig's `extends` and the workspace resolve
// as a real Worker's do; a dot name keeps it out of the workspace's packages.
const scratch = mkdtempSync(join(edge, "workers", ".motif-template-check-"));
let files: string[] = [];

beforeAll(() => {
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(join(edge, "workers"), { recursive: true });
  files = render("echo", scratch);
  // The rendered package's dependencies are Echo's; reuse its install.
  symlinkSync(join(echo, "node_modules"), join(scratch, "node_modules"), "dir");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("the template renders to a Worker whose generic files equal Echo's", () => {
  it("outside edge/workers/, where other tests would take it for a Worker, and as deep as one (FU-752)", () => {
    expect(relative(join(edge, "workers"), scratch).split(sep)[0]).toBe("..");
    expect(relative(scratch, edge)).toBe(relative(echo, edge));
  });

  it.each(GENERIC)("%s", (file) => {
    expect(readFileSync(join(scratch, file), "utf8")).toBe(readFileSync(join(echo, file), "utf8"));
  });

  it("holds no file beyond the generic ones and the Motif's own domain, tests and manifest", () => {
    const own = ["src/domain/manifest.ts", "src/domain/args.ts", "src/domain/tools.ts", "test/domain.test.ts"];
    expect(files.map((f) => relative(scratch, f)).sort()).toEqual([...GENERIC, ...own].sort());
  });

  it("leaves no placeholder behind", () => {
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/__(motif|Motif|MOTIF|motif-name)__/);
  });
});

describe("the rendered Worker", () => {
  it("typechecks", () => {
    execFileSync(join(edge, "node_modules", ".bin", "tsc"), ["-p", "."], { cwd: scratch, stdio: "pipe" });
  });

  it("passes its own Workers tests (the template's pins and the generic ones)", () => {
    const vitest = join(scratch, "node_modules", ".bin", "vitest");
    const report = join(scratch, "vitest-report.json");
    // Throws if any test fails; the JSON report (not the coloured console) shows they ran.
    execFileSync(vitest, ["run", "--project", "staging", "--project", "local", "--project", "production", "--reporter=json", `--outputFile=${report}`], {
      cwd: scratch,
      stdio: "pipe",
    });
    const r = JSON.parse(readFileSync(report, "utf8")) as { numTotalTests: number; numFailedTests: number; success: boolean };
    expect(r.success).toBe(true);
    expect(r.numFailedTests).toBe(0);
    expect(r.numTotalTests).toBeGreaterThan(0);
  });

  it("passes the domain-import check", () => {
    const out = execFileSync("node", [join(repo, "development", "scripts", "edge", "domain-imports.mjs"), edge, scratch], { encoding: "utf8", stdio: "pipe" });
    expect(out).toContain("domain imports ok");
  });
});

describe("new-motif", () => {
  it("names a Motif id's Worker, class and binding", () => {
    expect(namesFor("long_term")).toEqual({ __motif__: "long_term", __Motif__: "LongTerm", __MOTIF__: "LONG_TERM", "__motif-name__": "long-term" });
  });

  it.each([["Echo"], ["1echo"], ["echo-x"], ["echo.x"], [""], ["a__b"], ["a_"], ["cadence"]])("refuses the id %j", (id) => {
    expect(() => namesFor(id)).toThrow();
  });

  it("refuses a target that already exists", () => {
    expect(existsSync(echo)).toBe(true);
    expect(() => render("echo", echo)).toThrow(/already exists/);
  });
});

