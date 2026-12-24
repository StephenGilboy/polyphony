// OVT-0006 PR 2: the lint rule for Overture's browser scripts
// (edge/.oxlintrc.json, the workers/overture/public/** override). A planted
// file in the scripts' folder must fail on every HTML sink and every way of
// running a string as code, and a stream's own write() must not. It is planted
// in a scratch copy of edge/ that holds the same config, at the same path below
// it: the override's glob is read from the config's own folder, so it matches
// there just when it matches in the real one. Never plant it in public/ itself:
// while this file runs, the manifest and bundle tests list that folder and
// every Workers project reads it as it starts, so each could fail (FU-889). The real
// scripts must carry no lint directive, since a directive could switch the
// rule off from inside the file it guards. String timers (setTimeout("..."))
// are refused by the page CSP, which allows no 'unsafe-eval'. The output
// format is named (unix): oxlint picks GitHub's format by itself in Actions.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const EDGE = fileURLToPath(new URL("../../../../", import.meta.url));
const ASSETS = fileURLToPath(new URL("../../public/connect/assets/", import.meta.url));
/** The scripts' folder as the lint sees it, from edge/. */
const FOLDER = relative(EDGE, ASSETS);
const CONFIG = ".oxlintrc.json";
const PROBE = "sink-probe.js";
const scratch = mkdtempSync(join(tmpdir(), "overture-sink-lint-"));
/** Every script in the folder. */
const SCRIPTS = readdirSync(ASSETS).filter((n) => n.endsWith(".js")).sort();

const PLANTED: Record<string, string> = {
  innerHTML: 'document.body.innerHTML = "x";',
  outerHTML: 'document.body.outerHTML = "x";',
  insertAdjacentHTML: 'document.body.insertAdjacentHTML("beforeend", "x");',
  srcdoc: 'document.createElement("iframe").srcdoc = "x";',
  setHTMLUnsafe: 'document.body.setHTMLUnsafe("x");',
  createContextualFragment: 'document.createRange().createContextualFragment("x");',
  "document.write": 'document.write("x");',
  "document.writeln": 'document.writeln("x");',
  parseFromString: 'new DOMParser().parseFromString("x", "text/html");',
  parseHTMLUnsafe: 'Document.parseHTMLUnsafe("x");',
  "no-eval": 'eval("1");',
  "no-new-func": 'new Function("return 1");',
};

/** Lints one of the scripts' folder's files, in edge/ or in a copy of it, with that tree's config. */
function lint(tree: string, name: string): { status: number | null; out: string } {
  const r = spawnSync("pnpm", ["exec", "oxlint", "--format", "unix", "--config", join(tree, CONFIG), "--deny-warnings", "--no-ignore", join(tree, FOLDER, name)], { cwd: EDGE, encoding: "utf8" });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("security: given a browser script under workers/overture/public (security 1, 4)", () => {
  it("then every HTML sink and every string-to-code call fails the lint, and a stream's write does not", () => {
    const lines = Object.values(PLANTED);
    mkdirSync(join(scratch, FOLDER), { recursive: true });
    copyFileSync(join(EDGE, CONFIG), join(scratch, CONFIG));
    writeFileSync(join(scratch, FOLDER, PROBE), `${lines.join("\n")}\nconst stream = { write() {} };\nstream.write("fine");\n`);
    const { status, out } = lint(scratch, PROBE);
    expect(status).not.toBe(0);
    Object.keys(PLANTED).forEach((name, i) => {
      expect(out, name).toMatch(new RegExp(`${PROBE}:${i + 1}:\\d+: .*\\[Error/`, "u"));
    });
    expect(out).not.toMatch(new RegExp(`${PROBE}:${lines.length + 2}:`, "u"));
  });

  it("then the folder's scripts are the ones checked below, so a new one can't skip the check", () => {
    expect(SCRIPTS).toEqual(expect.arrayContaining(["accent.js", "chat.js", "page.js"]));
  });

  it.each(SCRIPTS)("then %s carries no lint directive and passes the lint", (name) => {
    expect(readFileSync(`${ASSETS}${name}`, "utf8")).not.toMatch(/(eslint|oxlint)-(disable|enable)/u);
    expect(lint(EDGE, name)).toEqual({ status: 0, out: "" });
  });
});
