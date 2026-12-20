// OVT-0007 PR 2: the browser a11y nightly may also be run by hand. The policy
// accepts a11y-nightly.yml as written (schedule and workflow_dispatch), and
// refuses each widening: inputs, another trigger, a secret, an environment or
// a permission above contents: read; and a manual run stays refused in any
// other scheduled workflow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorkflow, readYaml } from "../../lib/workflow-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const NAME = ".github/workflows/a11y-nightly.yml";
const TEXT = readFileSync(join(ROOT, NAME), "utf8");
const problems = (text, name = NAME) => checkWorkflow(readYaml(text, name), name);
const swap = (from, to) => {
  assert.ok(TEXT.includes(from), `a11y-nightly.yml no longer holds ${JSON.stringify(from)}`);
  return TEXT.replace(from, to);
};
const refused = (text, re, name = NAME) => {
  const p = problems(text, name);
  assert.ok(p.some((x) => re.test(x)), `expected ${re} in:\n${p.join("\n") || "(no problems)"}`);
};

test("given a11y-nightly.yml as written, the policy accepts its schedule and manual run", () => {
  assert.match(TEXT, /\n {2}workflow_dispatch:\n/);
  assert.deepEqual(problems(TEXT), []);
});

test("security: given the manual run with inputs, or another trigger beside it, it is refused", () => {
  refused(swap("  workflow_dispatch:\n", "  workflow_dispatch:\n    inputs:\n      ref:\n        type: string\n"), /on: must be schedule and workflow_dispatch, with no workflow_dispatch inputs/);
  refused(swap("  workflow_dispatch:\n", "  workflow_dispatch:\n  pull_request:\n"), /on: must be schedule and workflow_dispatch/);
});

test("security: given a secret, an environment or a write permission in the nightly, it is refused (a manual run may be on any ref)", () => {
  refused(swap("      POLYPHONY_A11Y: '1'\n", "      POLYPHONY_A11Y: '1'\n      TOKEN: ${{ secrets.GITHUB_TOKEN }}\n"), /reads no secret/);
  refused(swap("    runs-on: ubuntu-24.04\n", "    runs-on: ubuntu-24.04\n    environment: staging\n"), /runs in no environment/);
  refused(swap("permissions:\n  contents: read\n", "permissions:\n  contents: read\n  issues: write\n"), /permissions must be contents: read and nothing else/);
});

test("security: given a manual run beside a schedule in another workflow, it is still refused", () => {
  refused(TEXT, /workflow_dispatch is allowed only in/, ".github/workflows/other-nightly.yml");
});
