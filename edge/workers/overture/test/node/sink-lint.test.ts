// OVT-0006 PR 2: the lint rule for Overture's browser scripts
// (edge/.oxlintrc.json, the workers/overture/public/** override). A planted
// file in the scripts' folder must fail on every HTML sink and every way of
// running a string as code, and a stream's own write() must not. The
// planted file lives only for this test and is never committed; the real
// scripts must carry no lint directive, since a directive could switch the
// rule off from inside the file it guards. String timers (setTimeout("..."))
// are refused by the page CSP, which allows no 'unsafe-eval'. The output
// format is named (unix): oxlint picks GitHub's format by itself in Actions.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const EDGE = fileURLToPath(new URL("../../../../", import.meta.url));
const ASSETS = fileURLToPath(new URL("../../public/connect/assets/", import.meta.url));
const PROBE = `sink-probe-${process.pid}.js`;
/** Every script in the folder, read when the test starts (the probe is written later). */
const SCRIPTS = readdirSync(ASSETS).filter((n) => n.endsWith(".js") && !n.startsWith("sink-probe-")).sort();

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

function lint(file: string): { status: number | null; out: string } {
  const r = spawnSync("pnpm", ["exec", "oxlint", "--format", "unix", "--config", ".oxlintrc.json", "--deny-warnings", "--no-ignore", file], { cwd: EDGE, encoding: "utf8" });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

afterAll(() => rmSync(`${ASSETS}${PROBE}`, { force: true }));

describe("security: given a browser script under workers/overture/public (security 1, 4)", () => {
  it("then every HTML sink and every string-to-code call fails the lint, and a stream's write does not", () => {
    const lines = Object.values(PLANTED);
    writeFileSync(`${ASSETS}${PROBE}`, `${lines.join("\n")}\nconst stream = { write() {} };\nstream.write("fine");\n`);
    const { status, out } = lint(`workers/overture/public/connect/assets/${PROBE}`);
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
    expect(lint(`workers/overture/public/connect/assets/${name}`)).toEqual({ status: 0, out: "" });
  });
});
