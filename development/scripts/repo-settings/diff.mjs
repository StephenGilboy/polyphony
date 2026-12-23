#!/usr/bin/env node
// The repo settings (INFRA-0004; D-47, D-172, FU-028): settings.json resolved
// for this repository, the observed settings read from GitHub's REST API, the
// difference between them, and the calls that apply the file. Reads use the
// token given; nothing here prints a secret (secrets are compared by name).
//
// Usage: diff.mjs drift   read-only, with GH_SETTINGS_READ_TOKEN; exit 1 on drift
//        diff.mjs apply   Stephen's machine only (apply.sh); through `gh api`
// Environment: GITHUB_REPOSITORY (owner/name), POLYPHONY_REPO_OWNER,
// POLYPHONY_AGENT_LOGIN (empty until the agent account exists: D-172's fallback).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** settings.json with $owner and $agent filled in; without an agent, D-172's fallback. */
export function resolveSettings(raw, { owner, agent }) {
  if (!owner) throw new Error("the repository owner's login is needed (POLYPHONY_REPO_OWNER)");
  const sub = (v) => (v === "$owner" ? owner : v === "$agent" ? agent : v);
  const s = structuredClone(raw);
  delete s["//"];
  s.notes = [];
  for (const e of Object.values(s.environments)) e.reviewers = e.reviewers.map(sub);
  const collaborators = {};
  for (const [login, role] of Object.entries(s.collaborators)) {
    const l = sub(login);
    if (l) collaborators[l] = role;
  }
  s.collaborators = collaborators;
  if (!agent) {
    // It holds the account's login, and GitHub stores no empty variable (FU-912).
    s.variables = s.variables.filter((n) => n !== "POLYPHONY_AGENT_LOGIN");
    s.environments["production-gate"].prevent_self_review = false;
    s.notes.push("no agent identity yet (POLYPHONY_AGENT_LOGIN is empty): prevent self-review stays off on production-gate (the production approval, D-363), and D-172's fallback (an accepted risk) holds until the agent account exists");
  }
  return s;
}

function show(v) {
  return v === undefined ? "(absent)" : JSON.stringify(v);
}

// GitHub keeps every secret and variable name in capitals and treats names
// case-insensitively, so settings.json's TF_VAR_zone_id is GitHub's
// TF_VAR_ZONE_ID: lists of those names are compared in capitals.
const NAME_LIST = /(^|\.)(secrets|variables|dependabot_secrets)$/;

/** A secret or variable name as GitHub keeps it. */
export const githubName = (name) => String(name).toUpperCase();

function compare(path, want, got, out) {
  if (Array.isArray(want) || Array.isArray(got)) {
    const fold = NAME_LIST.test(path) ? githubName : String;
    const a = Array.isArray(want) ? [...want].map(fold).sort() : want;
    const b = Array.isArray(got) ? [...got].map(fold).sort() : got;
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${path}: expected ${show(a)}, got ${show(b)}`);
    return;
  }
  if (isObj(want) && isObj(got)) {
    for (const k of new Set([...Object.keys(want), ...Object.keys(got)])) compare(`${path}.${k}`, want[k], got[k], out);
    return;
  }
  if (want !== got) out.push(`${path}: expected ${show(want)}, got ${show(got)}`);
}

// FU-706: GitHub returns a repository's merge settings only to a token with
// contents read AND write (GET /repos/{owner}/{repo}), so the read-only
// settings token sees none of them. When every one is missing, they are
// reported as not visible to the token, never as drift; when only some are
// missing, or one the token sees differs, that is drift as before.
export const MERGE_SETTINGS = Object.freeze(["allow_merge_commit", "allow_rebase_merge", "allow_squash_merge", "squash_merge_commit_title", "squash_merge_commit_message", "allow_auto_merge", "delete_branch_on_merge"]);

const mergeHidden = (observed) => isObj(observed?.repository) && MERGE_SETTINGS.every((k) => observed.repository[k] === undefined);

/** The paths the token can't see, as "repository.<name>"; empty unless every merge setting is missing. */
export function notVisible(desired, observed) {
  if (!mergeHidden(observed)) return [];
  return MERGE_SETTINGS.filter((k) => desired?.repository?.[k] !== undefined).map((k) => `repository.${k}`);
}

/** Every difference, as "<path>: expected X, got Y". */
export function diffSettings(desired, observed) {
  const out = [];
  const hidden = new Set(notVisible(desired, observed));
  for (const k of new Set([...Object.keys(desired), ...Object.keys(observed)])) {
    if (k === "notes") continue;
    compare(k, desired[k], observed[k], out);
  }
  return out.filter((line) => !hidden.has(line.slice(0, line.indexOf(": "))));
}

const R = "/repos/:repo";
const status = (b) => ({ status: b ? "enabled" : "disabled" });

/** The REST calls that apply the file. No call writes a secret's value. */
export function applyCalls(d) {
  const calls = [];
  const c = (method, path, body) => calls.push({ method, path, body });
  c("PATCH", R, {
    ...d.repository,
    security_and_analysis: {
      secret_scanning: status(d.security.secret_scanning),
      secret_scanning_push_protection: status(d.security.secret_scanning_push_protection),
    },
  });
  c(d.security.dependabot_alerts ? "PUT" : "DELETE", `${R}/vulnerability-alerts`);
  c(d.security.dependabot_security_updates ? "PUT" : "DELETE", `${R}/automated-security-fixes`);
  c(d.security.private_vulnerability_reporting ? "PUT" : "DELETE", `${R}/private-vulnerability-reporting`);
  const a = d.actions;
  c("PUT", `${R}/actions/permissions`, { enabled: a.enabled, allowed_actions: a.allowed_actions, sha_pinning_required: a.sha_pinning_required });
  c("PUT", `${R}/actions/permissions/selected-actions`, { github_owned_allowed: a.github_owned_allowed, verified_allowed: a.verified_allowed, patterns_allowed: a.patterns_allowed });
  c("PUT", `${R}/actions/permissions/workflow`, { default_workflow_permissions: a.default_workflow_permissions, can_approve_pull_request_reviews: a.can_approve_pull_request_reviews });
  c("PUT", `${R}/actions/permissions/fork-pr-contributor-approval`, { approval_policy: a.fork_pr_approval });
  const m = d.ruleset_main;
  c("RULESET", `${R}/rulesets`, {
    name: "main",
    target: "branch",
    enforcement: "active",
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    bypass_actors: [],
    rules: [
      ...(m.deletion ? [{ type: "deletion" }] : []),
      ...(m.non_fast_forward ? [{ type: "non_fast_forward" }] : []),
      ...(m.required_linear_history ? [{ type: "required_linear_history" }] : []),
      ...(m.pull_request ? [{ type: "pull_request", parameters: { required_approving_review_count: 0, require_code_owner_review: m.require_code_owner_review, dismiss_stale_reviews_on_push: false, require_last_push_approval: false, required_review_thread_resolution: false } }] : []),
      { type: "required_status_checks", parameters: { strict_required_status_checks_policy: m.strict, required_status_checks: m.required_status_checks.map((context) => ({ context })) } },
    ],
  });
  for (const [name, e] of Object.entries(d.environments)) {
    c("PUT", `${R}/environments/${name}`, {
      wait_timer: 0,
      prevent_self_review: e.prevent_self_review,
      reviewers: e.reviewers.map((login) => ({ type: "User", login })),
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      can_admins_bypass: e.can_admins_bypass,
    });
    for (const b of e.branches) c("BRANCH_POLICY", `${R}/environments/${name}/deployment-branch-policies`, { name: b, type: "branch" });
  }
  for (const [login, role] of Object.entries(d.collaborators)) {
    if (role === "admin") continue; // the owner; never granted from here
    if (role !== "write") throw new Error(`collaborator ${login}: only write is ever granted from the settings file`);
    c("PUT", `${R}/collaborators/${login}`, { permission: "push" });
  }
  return calls;
}

const names = (list) => (list ?? []).map((x) => x.name).sort();

/** The observed settings, in the file's shape. get(path) -> { status, body }. */
export async function readObserved(get) {
  const body = async (p) => {
    const r = await get(p);
    if (r.status < 200 || r.status >= 300) throw new Error(`GET ${p} answered ${r.status}`);
    return r.body;
  };
  const repo = await body(R);
  const sa = repo.security_and_analysis ?? {};
  const on = (x) => x?.status === "enabled";
  const perms = await body(`${R}/actions/permissions`);
  const sel = perms.allowed_actions === "selected" ? await body(`${R}/actions/permissions/selected-actions`) : {};
  const wf = await body(`${R}/actions/permissions/workflow`);
  const fork = await body(`${R}/actions/permissions/fork-pr-contributor-approval`);
  const observed = {
    repository: Object.fromEntries(["allow_merge_commit", "allow_rebase_merge", "allow_squash_merge", "squash_merge_commit_title", "squash_merge_commit_message", "allow_auto_merge", "delete_branch_on_merge"].map((k) => [k, repo[k]])),
    security: {
      private_vulnerability_reporting: (await body(`${R}/private-vulnerability-reporting`)).enabled === true,
      dependabot_alerts: (await get(`${R}/vulnerability-alerts`)).status === 204,
      dependabot_security_updates: on(sa.dependabot_security_updates),
      secret_scanning: on(sa.secret_scanning),
      secret_scanning_push_protection: on(sa.secret_scanning_push_protection),
    },
    actions: {
      enabled: perms.enabled,
      allowed_actions: perms.allowed_actions,
      sha_pinning_required: perms.sha_pinning_required === true,
      github_owned_allowed: sel.github_owned_allowed,
      verified_allowed: sel.verified_allowed,
      patterns_allowed: sel.patterns_allowed ?? [],
      default_workflow_permissions: wf.default_workflow_permissions,
      can_approve_pull_request_reviews: wf.can_approve_pull_request_reviews,
      fork_pr_approval: fork.approval_policy,
    },
    ruleset_main: null,
    environments: {},
    collaborators: {},
    variables: names((await body(`${R}/actions/variables?per_page=100`)).variables),
    secrets: names((await body(`${R}/actions/secrets?per_page=100`)).secrets),
    dependabot_secrets: names((await body(`${R}/dependabot/secrets?per_page=100`)).secrets),
  };
  const main = (await body(`${R}/rulesets?includes_parents=false&per_page=100`)).find((r) => r.name === "main");
  if (main) {
    const rs = await body(`${R}/rulesets/${main.id}`);
    const rule = (t) => (rs.rules ?? []).find((r) => r.type === t);
    const pr = rule("pull_request");
    const sc = rule("required_status_checks");
    observed.ruleset_main = {
      pull_request: Boolean(pr),
      require_code_owner_review: pr?.parameters?.require_code_owner_review === true,
      required_status_checks: (sc?.parameters?.required_status_checks ?? []).map((x) => x.context),
      strict: sc?.parameters?.strict_required_status_checks_policy === true,
      required_linear_history: Boolean(rule("required_linear_history")),
      non_fast_forward: Boolean(rule("non_fast_forward")),
      deletion: Boolean(rule("deletion")),
    };
  }
  for (const e of (await body(`${R}/environments?per_page=100`)).environments ?? []) {
    const rr = (e.protection_rules ?? []).find((r) => r.type === "required_reviewers");
    const bp = e.deployment_branch_policy;
    const branches = !bp ? ["(any branch)"] : bp.protected_branches ? ["(protected branches)"] : (await body(`${R}/environments/${e.name}/deployment-branch-policies?per_page=100`)).branch_policies.map((b) => (b.type === "tag" ? `tag:${b.name}` : b.name));
    observed.environments[e.name] = {
      reviewers: (rr?.reviewers ?? []).map((r) => r.reviewer?.login ?? r.reviewer?.slug ?? `(${r.type})`),
      prevent_self_review: rr?.prevent_self_review === true,
      can_admins_bypass: e.can_admins_bypass !== false,
      branches,
      secrets: names((await body(`${R}/environments/${e.name}/secrets?per_page=100`)).secrets),
      variables: names((await body(`${R}/environments/${e.name}/variables?per_page=100`)).variables),
    };
  }
  for (const c of await body(`${R}/collaborators?affiliation=direct&per_page=100`)) observed.collaborators[c.login] = c.role_name;
  return observed;
}

function fetchGetter({ token, repo }) {
  const base = process.env.GITHUB_API_URL || "https://api.github.com";
  return async (path) => {
    const res = await fetch(`${base}${path.replace(":repo", repo)}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" } });
    return { status: res.status, body: res.status === 204 || res.status === 404 ? null : await res.json() };
  };
}

// `gh api` on Stephen's machine; a body goes on stdin, never on the command line.
function gh(method, path, body) {
  const args = ["api", "--method", method, path];
  if (body !== undefined) args.push("--input", "-");
  const r = spawnSync("gh", args, { input: body === undefined ? undefined : JSON.stringify(body), encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] });
  if (r.status !== 0) throw new Error(`gh api ${method} ${path} failed`);
  return r.stdout ? JSON.parse(r.stdout) : null;
}

/** Applies the file through `gh api` (Stephen's admin login). */
export function applySettings(desired, repo, call = gh) {
  const at = (p) => p.replace(":repo", repo);
  for (const { method, path, body } of applyCalls(desired)) {
    if (method === "RULESET") {
      const existing = call("GET", at(`${path}?includes_parents=false`)).find((r) => r.name === body.name);
      if (existing) call("PUT", at(`${path}/${existing.id}`), body);
      else call("POST", at(path), body);
    } else if (method === "BRANCH_POLICY") {
      const have = call("GET", at(path)).branch_policies.map((b) => b.name);
      if (!have.includes(body.name)) call("POST", at(path), body);
    } else if (path.includes("/environments/") && body?.reviewers) {
      const reviewers = body.reviewers.map((r) => ({ type: "User", id: call("GET", `/users/${r.login}`).id }));
      call(method, at(path), { ...body, reviewers });
    } else call(method, at(path), body);
  }
}

export function loadDesired(env = process.env) {
  const raw = JSON.parse(readFileSync(join(HERE, "settings.json"), "utf8"));
  return resolveSettings(raw, { owner: env.POLYPHONY_REPO_OWNER, agent: env.POLYPHONY_AGENT_LOGIN ?? "" });
}

async function main(cmd) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repo))) throw new Error("GITHUB_REPOSITORY (owner/name) is needed");
  const desired = loadDesired();
  for (const n of desired.notes) console.log(`note: ${n}`);
  if (cmd === "drift") {
    const token = process.env.GH_SETTINGS_READ_TOKEN;
    if (!token) throw new Error("GH_SETTINGS_READ_TOKEN is not set (the drift environment's read-only settings token)");
    const observed = await readObserved(fetchGetter({ token, repo }));
    const d = diffSettings(desired, observed);
    const hidden = notVisible(desired, observed);
    if (hidden.length) console.log(`not checked: ${hidden.join(", ")} (not visible to this token: GitHub shows merge settings only to a token with contents write; check them with an admin login)`);
    for (const line of d) console.log(`drift: ${line}`);
    if (d.length) {
      console.log(`repo settings: ${d.length} difference(s) from development/scripts/repo-settings/settings.json; change GitHub's settings to match, or the file in a PR`);
      return 1;
    }
    console.log("repo settings: no drift");
    return 0;
  }
  if (cmd === "apply") {
    applySettings(desired, repo);
    console.log("repo settings: applied");
    return 0;
  }
  console.error("usage: diff.mjs drift|apply");
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    process.exit(await main(process.argv[2]));
  } catch (e) {
    console.error(`repo settings: ${e.message}`);
    process.exit(1);
  }
}
