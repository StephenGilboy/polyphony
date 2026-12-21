// REP-0007 PR 1: repertoire-config-set.sh, the Owner's one step. A GitHub
// secret can't be read back, so the script judges the Owner's local file
// exactly as the deploy will, prints every gap at once (pre-flight first,
// read-only), and only when nothing is wrong sets the staging environment's
// POLYPHONY_REPERTOIRE_CONFIG itself, the value on stdin only. --check judges
// and sets nothing. No output holds a private term.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, runSet } from "../../../deploy/lib/repertoire-config-set.mjs";
import { LICENCE, PLANTED, library } from "../../environments/unit/repertoire-fixture.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const R = "owner/polyphony";

/** A gh that answers like GitHub for a logged-in Owner; `over` changes one answer by its first matching key. */
function fakeGh(over = {}) {
  const calls = [];
  const gh = (args, input) => {
    calls.push({ args, input });
    const key = args.join(" ");
    for (const [k, v] of Object.entries(over)) if (key.includes(k)) return v;
    if (key.startsWith("api user")) return { status: 0, stdout: "owner\n", stderr: "" };
    if (key.startsWith(`api repos/${R}/environments/staging --jq`)) return { status: 0, stdout: "staging\n", stderr: "" };
    if (key.startsWith(`api repos/${R}/environments/staging/variables/POLYPHONY_CONTENT_LICENCE`)) return { status: 0, stdout: `${LICENCE}\n`, stderr: "" };
    if (args[0] === "secret" && args[1] === "set") return { status: 0, stdout: "", stderr: "" };
    return { status: 1, stdout: "", stderr: "HTTP 404" };
  };
  return { gh, calls };
}

const files = (text) => (f) => {
  if (f !== "config.json") throw new Error("ENOENT");
  return text;
};
const run = ({ argv = ["staging", "config.json"], text = `${library()}\n`, gh = fakeGh(), loaderBuilt = true, repo = R } = {}) => ({ ...runSet({ argv, gh: gh.gh, readFile: files(text), loaderBuilt, repo }), calls: gh.calls });
const sets = (calls) => calls.filter((c) => c.args[0] === "secret");

test("given a sound config file, it sets staging's POLYPHONY_REPERTOIRE_CONFIG from stdin, as one line without content_licence", () => {
  const r = run();
  assert.equal(r.code, 0, r.lines.join("\n"));
  const s = sets(r.calls);
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].args, ["secret", "set", "POLYPHONY_REPERTOIRE_CONFIG", "--repo", R, "--env", "staging"]);
  assert.equal(s[0].input, library(), "the value goes on stdin, the trailing newline dropped");
  assert.match(r.lines.join("\n"), /is set in staging/);
});

test("given an indented, multi-line config file, it is set as one line holding the same config (so no brace becomes a mask)", () => {
  const pretty = `${JSON.stringify(JSON.parse(library()), null, 2)}\n`;
  assert.ok(pretty.split("\n").length > 10);
  const r = run({ text: pretty });
  assert.equal(r.code, 0, r.lines.join("\n"));
  const [s] = sets(r.calls);
  assert.doesNotMatch(s.input, /\n/);
  assert.deepEqual(JSON.parse(s.input), JSON.parse(library()));
});

test("given a gh call failing with an HTTP status, it names the status and nothing else of gh's output", () => {
  const r = run({ gh: fakeGh({ "secret set": { status: 1, stdout: "", stderr: `HTTP 403: ${PLANTED}` } }) });
  assert.match(r.lines.join("\n"), /failed \(HTTP 403\)/);
  assert.ok(!r.lines.join("\n").includes(PLANTED));
});

test("given --check, it judges and sets nothing", () => {
  const r = run({ argv: ["staging", "config.json", "--check"] });
  assert.equal(r.code, 0);
  assert.deepEqual(sets(r.calls), []);
  assert.match(r.lines[0], /--check: nothing set/);
});

test("given a config Repertoire's loader refuses, it names each member and rule and sets nothing", () => {
  for (const argv of [["staging", "config.json"], ["staging", "config.json", "--check"]]) {
    const r = run({ argv, text: library({ themes: ["Not A Slug"], max_import_batch: 0 }) });
    assert.equal(r.code, 1);
    assert.deepEqual(sets(r.calls), []);
    const out = r.lines.join("\n");
    assert.match(out, /themes\[0\] \(not_a_slug\)/);
    assert.match(out, /max_import_batch/);
    assert.match(out, /nothing was set/);
  }
});

test("given a staging config lacking the seed's Themes or Source labels, or naming content_licence, it is refused naming them", () => {
  const noSeed = run({ text: library({ themes: ["security-checks"], source_labels: ["Fixture project"] }) });
  assert.equal(noSeed.code, 1);
  assert.match(noSeed.lines.join("\n"), /lacks the Theme "deploys"/);
  assert.match(noSeed.lines.join("\n"), /lacks the Source label "Sample project"/);
  const licence = run({ text: library({ content_licence: "x" }) });
  assert.equal(licence.code, 1);
  assert.match(licence.lines.join("\n"), /names content_licence, which the deploy composes/);
  assert.deepEqual([...sets(noSeed.calls), ...sets(licence.calls)], []);
});

test("pre-flight: every missing prerequisite is listed at once, before the config is judged, and nothing is set", () => {
  const gh = fakeGh({ "api user": { status: 1, stdout: "", stderr: "not logged in" } });
  const r = run({ gh, loaderBuilt: false, argv: ["staging", "missing.json"], repo: "" });
  assert.equal(r.code, 1);
  const out = r.lines.join("\n");
  for (const want of [/repository isn't known/, /gh isn't logged in/, /config file can't be read/, /loader isn't built/]) assert.match(out, want);
  assert.deepEqual(sets(r.calls), []);
  const noLicence = run({ gh: fakeGh({ "variables/POLYPHONY_CONTENT_LICENCE": { status: 1, stdout: "", stderr: "HTTP 404" } }) });
  assert.equal(noLicence.code, 1);
  assert.match(noLicence.lines.join("\n"), /POLYPHONY_CONTENT_LICENCE is not set/);
  const noEnv = run({ gh: fakeGh({ "environments/staging --jq": { status: 1, stdout: "", stderr: "HTTP 404" } }) });
  assert.match(noEnv.lines.join("\n"), /the staging environment can't be read/);
  assert.deepEqual([...sets(noLicence.calls), ...sets(noEnv.calls)], []);
});

test("given production, or a wrong argument list, it refuses as usage (production's Library config is REP-0010's)", () => {
  assert.match(parseArgs(["production", "f.json"]).usage, /production's comes with REP-0010/);
  for (const argv of [[], ["staging"], ["staging", "a", "b"], ["staging", "a", "--force"], ["staging", "a", "--repo"]]) assert.ok(parseArgs(argv).usage, argv.join(" "));
  const r = run({ argv: ["production", "config.json"] });
  assert.equal(r.code, 2);
  assert.deepEqual(r.calls, [], "nothing is asked of GitHub");
});

test("given gh secret set failing, it says so and exits 1", () => {
  const r = run({ gh: fakeGh({ "secret set": { status: 1, stdout: "", stderr: "boom" } }) });
  assert.equal(r.code, 1);
  assert.match(r.lines.join("\n"), /gh secret set POLYPHONY_REPERTOIRE_CONFIG --env staging failed/);
});

test("security: given a planted private term, no line the script prints and no gh argument holds it, set, refused or failed", () => {
  const texts = [library(), library({ themes: ["Not A Slug"] }), library({ private_terms: [PLANTED, PLANTED] }), library({ content_licence: PLANTED }), `{"private_terms":["${PLANTED}"`];
  for (const text of texts) {
    for (const gh of [fakeGh(), fakeGh({ "secret set": { status: 1, stdout: "", stderr: PLANTED } })]) {
      const r = run({ text, gh });
      assert.ok(!r.lines.join("\n").includes(PLANTED), r.lines.join("\n"));
      assert.ok(r.calls.every((c) => !c.args.join(" ").includes(PLANTED)), "never in an argument");
    }
  }
});

test("the shell wrapper checks its tools first and runs the Node script", () => {
  const sh = readFileSync(join(REPO, "development/scripts/deploy/repertoire-config-set.sh"), "utf8");
  assert.match(sh, /command -v gh/);
  assert.match(sh, /exec node "\$here\/lib\/repertoire-config-set\.mjs" "\$@"/);
});
