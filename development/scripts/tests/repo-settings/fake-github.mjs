// The repo-settings suite's fake GitHub (INFRA-0004): from resolved settings
// (diff.mjs's resolveSettings) and an optional edit, writes the stub fetch's
// routes in GitHub's REST shapes, so drift.sh reads a world whose answers
// look like GitHub's, not like our own model.
// Usage: node fake-github.mjs <routes-out.json> <owner> <agent> [js-edit-of-s]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveSettings } from "../../repo-settings/diff.mjs";

const [out, owner, agent, edit] = process.argv.slice(2);
const HERE = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(join(HERE, "../../repo-settings/settings.json"), "utf8"));
const s = resolveSettings(raw, { owner, agent });
if (edit) new Function("s", edit)(s);
const R = "/repos/example-owner/example-repo";
const routes = [];
const add = (url, body, status = 200) => routes.push({ url: `${R.replaceAll("/", "\\/")}${url}`, body, status });
const en = (b) => ({ status: b ? "enabled" : "disabled" });
add("$", {
  ...s.repository,
  security_and_analysis: {
    secret_scanning: en(s.security.secret_scanning),
    secret_scanning_push_protection: en(s.security.secret_scanning_push_protection),
    dependabot_security_updates: en(s.security.dependabot_security_updates),
  },
});
add("\\/vulnerability-alerts$", null, s.security.dependabot_alerts ? 204 : 404);
add("\\/private-vulnerability-reporting$", { enabled: s.security.private_vulnerability_reporting });
add("\\/actions\\/permissions$", { enabled: s.actions.enabled, allowed_actions: s.actions.allowed_actions, sha_pinning_required: s.actions.sha_pinning_required });
add("\\/actions\\/permissions\\/selected-actions$", { github_owned_allowed: s.actions.github_owned_allowed, verified_allowed: s.actions.verified_allowed, patterns_allowed: s.actions.patterns_allowed });
add("\\/actions\\/permissions\\/workflow$", { default_workflow_permissions: s.actions.default_workflow_permissions, can_approve_pull_request_reviews: s.actions.can_approve_pull_request_reviews });
add("\\/actions\\/permissions\\/fork-pr-contributor-approval$", { approval_policy: s.actions.fork_pr_approval });
const m = s.ruleset_main;
add("\\/rulesets\\?", [{ id: 11, name: "main" }]);
add("\\/rulesets\\/11$", {
  id: 11, name: "main", target: "branch", enforcement: "active", conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } }, bypass_actors: [],
  rules: [
    m.deletion && { type: "deletion" },
    m.non_fast_forward && { type: "non_fast_forward" },
    m.required_linear_history && { type: "required_linear_history" },
    m.pull_request && { type: "pull_request", parameters: { required_approving_review_count: 0, require_code_owner_review: m.require_code_owner_review, dismiss_stale_reviews_on_push: false, require_last_push_approval: false, required_review_thread_resolution: false } },
    { type: "required_status_checks", parameters: { strict_required_status_checks_policy: m.strict, required_status_checks: m.required_status_checks.map((context) => ({ context })) } },
  ].filter(Boolean),
});
add("\\/environments\\?", {
  environments: Object.entries(s.environments).map(([name, e]) => ({
    name,
    can_admins_bypass: e.can_admins_bypass,
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    protection_rules: [
      { type: "branch_policy" },
      ...(e.reviewers.length || e.prevent_self_review ? [{ type: "required_reviewers", prevent_self_review: e.prevent_self_review, reviewers: e.reviewers.map((login) => ({ type: "User", reviewer: { login } })) }] : []),
    ],
  })),
});
for (const [name, e] of Object.entries(s.environments)) {
  add(`\\/environments\\/${name}\\/deployment-branch-policies`, { branch_policies: e.branches.map((n) => ({ name: n, type: "branch" })) });
  add(`\\/environments\\/${name}\\/secrets`, { secrets: e.secrets.map((n) => ({ name: n })) });
  add(`\\/environments\\/${name}\\/variables`, { variables: e.variables.map((n) => ({ name: n })) });
}
add("\\/collaborators\\?", Object.entries(s.collaborators).map(([login, role]) => ({ login, role_name: role })));
add("\\/actions\\/secrets\\?", { secrets: s.secrets.map((n) => ({ name: n })) });
add("\\/actions\\/variables\\?", { variables: s.variables.map((n) => ({ name: n, value: n === "POLYPHONY_AGENT_LOGIN" ? agent : "x" })) });
add("\\/dependabot\\/secrets\\?", { secrets: s.dependabot_secrets.map((n) => ({ name: n })) });
writeFileSync(out, JSON.stringify(routes));
