// INFRA-0004: production promotes only the newest commit on main that passed
// staging-live.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mayPromote, passedShas } from "../../../deploy/lib/promotion.mjs";

const sha = (c) => c.repeat(40);
const BOT = { login: "github-actions[bot]" };
const AGENT = { login: "example-agent" };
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

test("given deployments and their statuses, only those whose latest status is success count as passed", () => {
  const deployments = [
    { id: 1, sha: sha("a"), creator: BOT },
    { id: 2, sha: sha("b"), creator: BOT },
    { id: 3, sha: sha("c"), creator: BOT },
    { id: 4, sha: sha("d"), creator: BOT },
  ];
  const ok = (state) => ({ state, creator: BOT });
  const statuses = { 1: [ok("success")], 2: [ok("failure"), ok("success")], 3: [ok("in_progress")], 4: [] };
  assert.deepEqual(passedShas(deployments, statuses), [sha("a")]);
});

test("security: given a deployment created by anyone but github-actions[bot], it never counts as passed", () => {
  const deployments = [
    { id: 1, sha: sha("a"), creator: AGENT },
    { id: 2, sha: sha("b") },
  ];
  const statuses = { 1: [{ state: "success", creator: BOT }], 2: [{ state: "success", creator: BOT }] };
  assert.deepEqual(passedShas(deployments, statuses), []);
});

test("security: given a foreign success status on top of a failed run, the run still counts as failed", () => {
  const deployments = [{ id: 1, sha: sha("a"), creator: BOT }, { id: 2, sha: sha("b"), creator: BOT }];
  const statuses = {
    1: [{ state: "success", creator: AGENT }, { state: "failure", creator: BOT }],
    2: [{ state: "success", creator: { login: "github-actions" } }],
  };
  assert.deepEqual(passedShas(deployments, statuses), []);
});

test("given a foreign status on top of a passed run, the workflow's own latest status decides", () => {
  const deployments = [{ id: 1, sha: sha("a"), creator: BOT }];
  const statuses = { 1: [{ state: "failure", creator: AGENT }, { state: "success", creator: BOT }] };
  assert.deepEqual(passedShas(deployments, statuses), [sha("a")]);
});
