// INFRA-0004: production promotes only the newest commit on main that passed
// staging-live, read from the Actions API: the staging-live job's result in a
// deploy.yml push run on main (round 2: deployment statuses can be forged by a
// branch workflow's GITHUB_TOKEN; job results can't be written).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainPushRun, mayPromote, passedFromRuns } from "../../../deploy/lib/promotion.mjs";
import { readYaml } from "../../../lib/workflow-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const sha = (c) => c.repeat(40);
const REPO = "example-owner/example-repo";
const WORKFLOW = { id: 42, path: ".github/workflows/deploy.yml" };
const history = [sha("d"), sha("c"), sha("b"), sha("a")]; // newest first

test("given the newest commit that passed staging-live, promotion is allowed", () => {
  assert.deepEqual(mayPromote({ sha: sha("c"), history, passed: [sha("a"), sha("c")] }), { ok: true });
});

test("security: given a commit without a passing staging-live run, promotion is refused", () => {
  const r = mayPromote({ sha: sha("d"), history, passed: [sha("c")] });
  assert.equal(r.ok, false);
  assert.match(r.reason, /no passing staging-live/);
});

test("security: given a commit older than the newest that passed, promotion is refused naming the newer one", () => {
  const r = mayPromote({ sha: sha("b"), history, passed: [sha("b"), sha("c")] });
  assert.equal(r.ok, false);
  assert.match(r.reason, /older than cccccccccccc/);
});

test("security: given a commit that is not on main, promotion is refused", () => {
  const r = mayPromote({ sha: sha("e"), history, passed: [sha("e")] });
  assert.equal(r.ok, false);
  assert.match(r.reason, /not on main/);
});

test("given a malformed sha, promotion is refused", () => {
  assert.equal(mayPromote({ sha: "HEAD", history, passed: ["HEAD"] }).ok, false);
});

// A deploy.yml push run on main for <c>, and its latest jobs.
const run = (id, c, o = {}) => ({
  id, head_sha: sha(c), head_branch: "main", event: "push", workflow_id: WORKFLOW.id, path: WORKFLOW.path,
  repository: { full_name: REPO }, head_repository: { full_name: REPO }, ...o,
});
const jobs = (id, c, conclusion, o = {}) => [
  { run_id: id, name: "staging", head_sha: sha(c), conclusion: "success", run_attempt: 1 },
  { run_id: id, name: "staging-live", head_sha: sha(c), conclusion, run_attempt: 1, ...o },
];
const passed = (runs, jobsByRun, o = {}) => passedFromRuns({ repo: REPO, defaultBranch: "main", workflow: WORKFLOW, runs, jobsByRun, ...o });

test("given deploy.yml push runs on main, only those whose staging-live job succeeded count as passed", () => {
  const runs = [run(1, "a"), run(2, "b"), run(3, "c"), run(4, "d")];
  const byRun = { 1: jobs(1, "a", "success"), 2: jobs(2, "b", "failure"), 3: jobs(3, "c", null), 4: [jobs(4, "d", "success")[0]] };
  assert.deepEqual(passed(runs, byRun), [sha("a")]);
});

test("security: given a failed staging-live job, the commit has not passed, whatever deployment statuses say", () => {
  // The deployment records aren't an input any more: a forged success status
  // (from a branch workflow's GITHUB_TOKEN, creator github-actions[bot]) can't reach the rule.
  assert.deepEqual(passed([run(1, "a")], { 1: jobs(1, "a", "failure") }), []);
  assert.deepEqual(passed([run(1, "a")], { 1: jobs(1, "a", "cancelled") }), []);
  assert.deepEqual(passed([run(1, "a")], {}), []);
});

test("security: given a successful staging-live job in a run on another branch, it never counts", () => {
  assert.deepEqual(passed([run(1, "a", { head_branch: "agent-branch" })], { 1: jobs(1, "a", "success") }), []);
  assert.equal(isMainPushRun(run(1, "a", { head_branch: "agent-branch" }), { repo: REPO, defaultBranch: "main", workflow: WORKFLOW }), false);
});

test("security: given a successful staging-live job from another workflow, event or repository, it never counts", () => {
  const forged = [
    run(1, "a", { workflow_id: 99, path: ".github/workflows/forge.yml" }),
    run(2, "a", { path: ".github/workflows/forge.yml" }),
    run(3, "a", { workflow_id: 99 }),
    run(4, "a", { path: ".github/workflows/deploy.yml@agent-branch" }),
    run(5, "a", { event: "workflow_dispatch" }),
    run(6, "a", { event: "pull_request" }),
    run(7, "a", { head_repository: { full_name: "someone/fork" } }),
    run(8, "a", { repository: undefined }),
    run(9, "a", { head_sha: "HEAD" }),
  ];
  const byRun = Object.fromEntries(forged.map((r) => [r.id, jobs(r.id, "a", "success")]));
  assert.deepEqual(passed(forged, byRun), []);
});

test("security: given a job list that belongs to another run or commit, it never counts", () => {
  assert.deepEqual(passed([run(1, "a")], { 1: jobs(2, "a", "success") }), []);
  assert.deepEqual(passed([run(1, "a")], { 1: jobs(1, "b", "success") }), []);
});

test("given a re-run of staging-live, its latest attempt decides", () => {
  const two = (first, second) => [
    { run_id: 1, name: "staging-live", head_sha: sha("a"), conclusion: first, run_attempt: 1 },
    { run_id: 1, name: "staging-live", head_sha: sha("a"), conclusion: second, run_attempt: 2 },
  ];
  assert.deepEqual(passed([run(1, "a")], { 1: two("failure", "success") }), [sha("a")]);
  assert.deepEqual(passed([run(1, "a")], { 1: two("success", "failure") }), []);
});

test("given the run's workflow path with its ref, main's counts", () => {
  for (const path of [".github/workflows/deploy.yml@main", ".github/workflows/deploy.yml@refs/heads/main"]) {
    assert.deepEqual(passed([run(1, "a", { path })], { 1: jobs(1, "a", "success") }), [sha("a")], path);
  }
});

test("security: given a default branch other than main, or a workflow that isn't deploy.yml, promotion refuses", () => {
  assert.throws(() => passed([run(1, "a")], { 1: jobs(1, "a", "success") }, { defaultBranch: "agent-branch" }), /default branch is agent-branch/);
  assert.throws(() => passed([run(1, "a")], { 1: jobs(1, "a", "success") }, { workflow: { id: 42, path: ".github/workflows/forge.yml" } }), /not \.github\/workflows\/deploy\.yml/);
});

test("security: the committed production job can read Actions and nothing broader, and staging-live is a job of deploy.yml", () => {
  const w = readYaml(readFileSync(join(ROOT, ".github/workflows/deploy.yml"), "utf8"), "deploy.yml");
  assert.deepEqual(w.jobs.production.permissions, { contents: "read", actions: "read" });
  assert.ok(w.jobs["staging-live"], "staging-live job");
  assert.equal(w.jobs["staging-live"].name, undefined, "the API names the job by its key");
});
