// INFRA-0004 (D-172, FU-028): the committed repo settings and their drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyCalls, diffSettings, resolveSettings, notVisible } from "../../../repo-settings/diff.mjs";
import { ALLOWED_USES } from "../../../lib/workflow-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const RAW = JSON.parse(readFileSync(join(ROOT, "development/scripts/repo-settings/settings.json"), "utf8"));
const ctx = { owner: "owner-login", agent: "agent-login" };
const desired = () => resolveSettings(RAW, ctx);
const clone = (x) => structuredClone(x);

test("given the observed settings equal the file, there is no drift", () => {
  assert.deepEqual(diffSettings(desired(), clone(desired())), []);
});

test("given GitHub keeps secret and variable names in capitals, names that differ only in case are no drift, and a missing or extra name still is", () => {
  const o = clone(desired());
  const up = (list) => list.map((n) => n.toUpperCase());
  for (const e of Object.values(o.environments)) {
    e.secrets = up(e.secrets);
    e.variables = up(e.variables);
  }
  o.secrets = up(o.secrets);
  o.variables = up(o.variables);
  o.dependabot_secrets = up(o.dependabot_secrets);
  assert.ok(o.environments.staging.secrets.includes("TF_VAR_ZONE_ID"), "settings.json lists TF_VAR_zone_id");
  assert.deepEqual(diffSettings(desired(), o), []);
  const missing = clone(o);
  missing.environments.drift.secrets = missing.environments.drift.secrets.filter((n) => n !== "GH_SETTINGS_READ_TOKEN");
  missing.environments.staging.variables.push("SOMETHING_EXTRA");
  const d = diffSettings(desired(), missing).join("\n");
  assert.match(d, /environments\.drift\.secrets/);
  assert.match(d, /environments\.staging\.variables/);
});

test("security: given the production approval (D-363), production-gate has Stephen as its only reviewer, main only, no admin bypass, prevent self-review on, and no secrets or variables", () => {
  const g = desired().environments["production-gate"];
  assert.deepEqual(g.reviewers, ["owner-login"]);
  assert.deepEqual(g.branches, ["main"]);
  assert.equal(g.can_admins_bypass, false);
  assert.equal(g.prevent_self_review, true);
  assert.deepEqual(g.secrets, []);
  assert.deepEqual(g.variables, []);
  for (const [name, e] of Object.entries(desired().environments)) {
    assert.deepEqual(e.branches, ["main"], `${name} is main only`);
    assert.equal(e.can_admins_bypass, false, name);
    if (name !== "production-gate") assert.deepEqual(e.reviewers, [], `${name} has no reviewer`);
  }
});

test("security: given the apply calls, production-gate gets its reviewer before production loses its own, so there is never a moment with no approval", () => {
  const paths = applyCalls(desired()).filter((c) => c.method === "PUT" && /\/environments\/[^/]+$/.test(c.path)).map((c) => c.path.split("/").pop());
  assert.ok(paths.indexOf("production-gate") >= 0 && paths.indexOf("production-gate") < paths.indexOf("production"), paths.join(","));
});

test("security: given the environments, the read-only ones hold no write credential's name", () => {
  for (const name of ["staging-live", "production-plan", "drift"]) {
    for (const s of desired().environments[name].secrets) {
      assert.ok(!/^(SHARED_|STAGING_|PRODUCTION_)?TF_STATE_R2_ACCESS_KEY_ID$|^CLOUDFLARE_API_TOKEN$/.test(s), `${name} holds ${s}`);
    }
  }
  assert.ok(!desired().environments["staging-live"].secrets.some((s) => /API_TOKEN/.test(s)));
  assert.ok(!Object.values(desired().environments).some((e) => e.secrets.includes("CF_ACCESS_CLIENT_SECRET")), "D-150: never a GitHub secret");
  // drift's two Backblaze keys list the copies there and can't open or add one (D-399).
  const listing = ["PRODUCTION_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY", "STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY"];
  assert.deepEqual(Object.entries(desired().environments).flatMap(([n, e]) => e.secrets.filter((s) => /OUTSIDE_LIST/.test(s)).map((s) => `${n}/${s}`)).sort(), listing.map((s) => `drift/${s}`));
  for (const name of ["staging-live", "production-plan", "drift"]) {
    assert.ok(!desired().environments[name].secrets.some((s) => /TOTP|BACKUP|RECOVERY/.test(s) && !listing.includes(s)), `the live checks, the plan and drift hold no Owner TOTP secret and no recovery key or signing root (${name}; D-374, D-397)`);
  }
  for (const name of ["staging", "production"]) {
    assert.deepEqual(desired().environments[name].secrets.filter((s) => /TOTP|BACKUP_CODE/.test(s)).sort(), ["POLYPHONY_OWNER_TOTP_SECRET"], `${name}'s TOTP secret is random, from the bootstrap (D-374); backup codes are Fermata's alone (D-355)`);
  }
});

test("security: given an extra collaborator, the agent with maintain or admin, or the agent as a reviewer, drift fails naming it", () => {
  const o = clone(desired());
  o.collaborators["someone-else"] = "write";
  assert.match(diffSettings(desired(), o).join("\n"), /collaborators\.someone-else/);
  for (const role of ["maintain", "admin"]) {
    const o2 = clone(desired());
    o2.collaborators["agent-login"] = role;
    assert.match(diffSettings(desired(), o2).join("\n"), /collaborators\.agent-login.*write.*got.*(maintain|admin)/);
  }
  const o3 = clone(desired());
  o3.environments["production-gate"].reviewers.push("agent-login");
  assert.match(diffSettings(desired(), o3).join("\n"), /environments\.production-gate\.reviewers/);
});

test("security: given prevent self-review off or admin bypass on, drift fails", () => {
  const o = clone(desired());
  o.environments["production-gate"].prevent_self_review = false;
  o.environments["production-gate"].can_admins_bypass = true;
  const d = diffSettings(desired(), o).join("\n");
  assert.match(d, /prevent_self_review/);
  assert.match(d, /can_admins_bypass/);
});

test("security: given a repository or Dependabot secret, or an unexpected environment secret name, drift fails", () => {
  const o = clone(desired());
  o.secrets.push("LEAKY");
  o.dependabot_secrets.push("NPM_TOKEN");
  o.environments.staging.secrets.push("EXTRA");
  const d = diffSettings(desired(), o).join("\n");
  assert.match(d, /^secrets/m);
  assert.match(d, /^dependabot_secrets/m);
  assert.match(d, /environments\.staging\.secrets/);
});

test("given the file's allowed actions, they equal the workflow policy's ALLOWED_USES", () => {
  assert.deepEqual([...desired().actions.patterns_allowed].sort(), [...ALLOWED_USES].sort());
});

test("given PLAT-0005's checklist, the file keeps it: squash only, no auto-merge, read-only workflow token, Actions can't approve PRs", () => {
  const d = desired();
  assert.equal(d.repository.allow_merge_commit, false);
  assert.equal(d.repository.allow_rebase_merge, false);
  assert.equal(d.repository.allow_squash_merge, true);
  assert.equal(d.repository.allow_auto_merge, false);
  assert.equal(d.actions.default_workflow_permissions, "read");
  assert.equal(d.actions.can_approve_pull_request_reviews, false);
  assert.deepEqual(d.ruleset_main.required_status_checks, ["check"]);
  assert.equal(d.variables.includes("POLYPHONY_UPSTREAM_OWNER_NAMES"), true, "FU-291");
});

test("given no agent identity yet (fallback (c)), the file resolves with prevent self-review off and says so", () => {
  const d = resolveSettings(RAW, { owner: "owner-login", agent: "" });
  assert.equal(d.environments["production-gate"].prevent_self_review, false);
  assert.deepEqual(Object.keys(d.collaborators), ["owner-login"]);
  assert.match(d.notes.join("\n"), /no agent identity.*D-172's fallback/);
});

test("given no agent identity yet, its login variable isn't expected, and with one it is", () => {
  const none = resolveSettings(RAW, { owner: "owner-login", agent: "" });
  assert.deepEqual(none.variables, ["POLYPHONY_UPSTREAM_OWNER_NAMES"]);
  assert.deepEqual(diffSettings(none, clone(none)), []);
  assert.ok(desired().variables.includes("POLYPHONY_AGENT_LOGIN"));
});

test("security: given an agent account whose login variable is deleted, drift still fails: the account and prevent self-review no longer match", () => {
  const d = diffSettings(resolveSettings(RAW, { owner: "owner-login", agent: "" }), clone(desired())).join("\n");
  assert.match(d, /collaborators\.agent-login/);
  assert.match(d, /production-gate\.prevent_self_review/);
  const o = clone(resolveSettings(RAW, { owner: "owner-login", agent: "" }));
  o.variables.push("SOMETHING_EXTRA");
  assert.match(diffSettings(resolveSettings(RAW, { owner: "owner-login", agent: "" }), o).join("\n"), /^variables: /);
});

test("security: given the apply calls, none writes a secret value, and the agent is only ever given push", () => {
  const calls = applyCalls(desired());
  const text = JSON.stringify(calls);
  assert.ok(!calls.some((c) => /\/secrets\//.test(c.path) && c.method !== "DELETE"));
  const collab = calls.filter((c) => /\/collaborators\//.test(c.path));
  assert.deepEqual(collab.map((c) => [c.path.split("/").pop(), c.body.permission]), [["agent-login", "push"]]);
  const prod = calls.find((c) => c.path.endsWith("/environments/production-gate"));
  assert.equal(prod.body.prevent_self_review, true);
  assert.equal(prod.body.can_admins_bypass, false);
  assert.deepEqual(prod.body.reviewers, [{ type: "User", login: "owner-login" }]);
  assert.deepEqual(prod.body.deployment_branch_policy, { protected_branches: false, custom_branch_policies: true });
  assert.ok(text.includes("deployment-branch-policies"));
});

test("given the deploy jobs' credential map, each environment's expected secret names are exactly the job's", async () => {
  const { optionalSecretNames, secretNames } = await import("../../../deploy/lib/config.mjs");
  const identity = ["POLYPHONY_OWNER_EMAIL", "POLYPHONY_ACCESS_OWNER_IDENTITY"];
  for (const [name, e] of Object.entries(desired().environments)) {
    if (name === "production-gate") { assert.deepEqual(e.secrets, [], name); continue; }
    // A job's optional secrets (REP-0007: staging's Library config) are listed too, so the drift check expects them.
    // GitHub's recovery key (OPS-0005, D-397) is in the environment for a restore; no job reads it until one does,
    // and the same goes for the Backblaze key that opens the copies there (D-399).
    const unread = ["staging", "production"].includes(name) ? ["POLYPHONY_RECOVERY_KEY", "POLYPHONY_BACKUP_OUTSIDE_READ_KEY"] : [];
    // drift's daily check of the copies is a job of its own, with its own two keys (D-399).
    if (name === "drift") unread.push("STAGING_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY", "PRODUCTION_POLYPHONY_BACKUP_OUTSIDE_LIST_KEY");
    const want = [...unread, ...secretNames(name), ...optionalSecretNames(name), ...(["staging", "production"].includes(name) ? identity : [])].sort();
    assert.deepEqual([...e.secrets].sort(), want, name);
  }
});

// FU-706: GitHub returns a repository's merge settings only to a token with
// contents read and write; the read-only settings token sees none of them.
const MERGE_FIELDS = ["allow_merge_commit", "allow_rebase_merge", "allow_squash_merge", "squash_merge_commit_title", "squash_merge_commit_message", "allow_auto_merge", "delete_branch_on_merge"];
const withoutMerge = () => { const o = clone(desired()); for (const k of MERGE_FIELDS) delete o.repository[k]; return o; };

test("given a token that sees none of the merge settings, drift reports them as not visible, not as drift", () => {
  const observed = withoutMerge();
  assert.deepEqual(diffSettings(desired(), observed), []);
  assert.deepEqual(notVisible(desired(), observed), MERGE_FIELDS.map((k) => `repository.${k}`));
});

test("security: given a merge setting the token can see that differs, drift fails naming it", () => {
  const observed = clone(desired());
  observed.repository.allow_merge_commit = true;
  assert.deepEqual(diffSettings(desired(), observed), ["repository.allow_merge_commit: expected false, got true"]);
  assert.deepEqual(notVisible(desired(), observed), []);
});

test("security: given only some merge settings missing, the missing ones are drift", () => {
  const observed = clone(desired());
  delete observed.repository.allow_auto_merge;
  assert.deepEqual(diffSettings(desired(), observed), ["repository.allow_auto_merge: expected false, got (absent)"]);
  assert.deepEqual(notVisible(desired(), observed), []);
});

test("security: given a setting outside the merge settings missing, it is drift", () => {
  const observed = withoutMerge();
  delete observed.security.secret_scanning;
  assert.equal(diffSettings(desired(), observed).length, 1);
});
