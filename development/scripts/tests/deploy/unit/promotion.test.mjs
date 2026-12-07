// INFRA-0004: production promotes only the newest commit on main that passed
// staging-live.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mayPromote, passedShas } from "../../../deploy/lib/promotion.mjs";

const sha = (c) => c.repeat(40);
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
    { id: 1, sha: sha("a") },
    { id: 2, sha: sha("b") },
    { id: 3, sha: sha("c") },
    { id: 4, sha: sha("d") },
  ];
  const statuses = { 1: [{ state: "success" }], 2: [{ state: "failure" }, { state: "success" }], 3: [{ state: "in_progress" }], 4: [] };
  assert.deepEqual(passedShas(deployments, statuses), [sha("a")]);
});
