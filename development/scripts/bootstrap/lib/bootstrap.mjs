#!/usr/bin/env node
// The local bootstrap (INFRA-0004; D-47, D-172, FU-130, FU-150, FU-151): run
// once by Stephen, on his machine, through bootstrap.sh. Idempotent: what
// exists is kept unless --rotate names it. Its core (runBootstrap) takes its
// GitHub, Cloudflare and state adapters as arguments, so it is tested with
// fakes; the real adapters use `gh` (Stephen's admin login), Cloudflare's API
// (one short-lived "Create Additional Tokens" token) and R2's S3 API.
// Secrets go to GitHub on stdin and are shown only through show(), once.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrap as stateBootstrap, plannedSteps } from "../../infra/lib/state-bootstrap.mjs";
import { r2Client } from "./s3.mjs";
import { randomBackupCodes, randomTotpSecret } from "../../deploy/lib/generated.mjs";
import { applySettings, resolveSettings } from "../../repo-settings/diff.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../..");
const ENVIRONMENTS = ["staging", "staging-live", "production-plan", "production", "drift"];
const EXPIRES_IN_DAYS = 90;

// Cloudflare's permission group names (the API's, not the dashboard's "Edit").
// A name the account doesn't list fails the run, naming it.
const STAGING_DEPLOY = [
  ...["Workers Scripts Write", "D1 Write", "Workers KV Storage Write", "Workers R2 Storage Write", "Access: Apps and Policies Write", "Access: Service Tokens Write", "Access: Organizations, Identity Providers, and Groups Read", "Turnstile Sites Write", "Notifications Write", "Account Settings Read", "Account Mass URL Redirects Read"].map((name) => ({ name, scope: "account" })),
  ...["Workers Routes Write", "DNS Write", "Email Routing Rules Write", "Zone Read", "Zone Settings Read", "Zone Transform Rules Read", "Dynamic URL Redirects Read", "Origin Rules Read", "Page Rules Read"].map((name) => ({ name, scope: "zone" })),
];
const readForm = (perms) => [...new Map(perms.map((p) => [p.name.replace(/ Write$/, " Read"), { ...p, name: p.name.replace(/ Write$/, " Read") }])).values()];
const PRODUCTION_DEPLOY = STAGING_DEPLOY.filter((p) => !/^(Access|Notifications)/.test(p.name));

/** The four API tokens the bootstrap mints, each with an expiry, and where each goes. */
export function tokenSpecs() {
  const spec = (permissions, env, secret) => ({ permissions, env, secret, expiresInDays: EXPIRES_IN_DAYS });
  return {
    "polyphony-deploy-staging": spec(STAGING_DEPLOY, "staging", "CLOUDFLARE_API_TOKEN"),
    "polyphony-deploy-production": spec(PRODUCTION_DEPLOY, "production", "CLOUDFLARE_API_TOKEN"),
    "polyphony-plan-readonly-production": spec(readForm(PRODUCTION_DEPLOY), "production-plan", "CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION"),
    "polyphony-drift-readonly": spec(readForm(STAGING_DEPLOY), "drift", "CLOUDFLARE_API_TOKEN_READONLY"),
  };
}

/** D-172: the agent account and its token, checked before prevent self-review goes on. */
export function agentFindings({ role, reviewerOn = [], tokenReadsSecrets, tokenIsAdmin = false, tokenWritesDeployments = false }) {
  const out = [];
  if (role !== "write") out.push(`the agent account's role is ${role ?? "none"}; it must be write (never maintain or admin)`);
  for (const env of reviewerOn) out.push(`the agent account is a reviewer on ${env}; it must never be`);
  if (tokenReadsSecrets) out.push("the agent token can read environment secrets' names; it must have no Secrets or Environments permission");
  if (tokenIsAdmin) out.push("the agent token has Administration permission; it must not");
  // The promotion rule reads job results, not deployments, but a token that
  // can write deployments has no business here either.
  if (tokenWritesDeployments) out.push("the agent token can create deployments; it must have no Deployments permission");
  return out;
}

/**
 * What an agent-token probe's answer means (D-172). kind "read": a GET the
 * token must not be allowed; "write": the deployments POST for an invalid ref,
 * which creates nothing. true: allowed; false: GitHub refused it for lack of
 * permission (403 "Resource not accessible...") or doesn't show it (404).
 * Anything else that isn't a clear answer (401 for an expired or revoked
 * token, any other 403 such as a rate limit, 429, a 5xx, an unexpected code)
 * throws, so the bootstrap stops instead of reading it as "no access".
 */
export function probeAnswer(kind, status, message = "") {
  if (kind !== "read" && kind !== "write") throw new Error(`unknown probe kind ${kind}`);
  if (status === 403 && /^Resource not accessible\b/.test(String(message))) return false;
  if (status === 404) return false;
  if (kind === "read" && status === 200) return true;
  // A token with Deployments write gets past the permission check, then the
  // invalid ref is refused (409/422) or, unexpectedly, accepted (2xx).
  if (kind === "write" && ((status >= 200 && status < 300) || status === 409 || status === 422)) return true;
  const why =
    status === 401 ? "the token was refused (401): expired or revoked? Make a new agent token"
    : status === 403 ? `GitHub answered 403 without refusing the permission${/rate limit/i.test(String(message)) ? " (a rate limit: wait and run again)" : ""}`
    : status === 429 ? "GitHub rate-limited the probe (429): wait and run again"
    : `GitHub answered ${status}`;
  throw new Error(`agent identity: couldn't check the agent token's permissions: ${why}`);
}

async function probe(kind, res) {
  let message = "";
  try {
    message = String((await res.json())?.message ?? "");
  } catch {
    // no JSON body: the status alone decides
  }
  return probeAnswer(kind, res.status, message);
}

// Which state credential goes to which environment secret.
function stateSecrets(s, endpoint) {
  const rw = (r, p = "") => ({ [`${p}TF_STATE_R2_ACCESS_KEY_ID`]: s[r].readWrite.accessKeyId, [`${p}TF_STATE_R2_SECRET_ACCESS_KEY`]: s[r].readWrite.secretAccessKey, [`${p}TF_STATE_PASSPHRASE`]: s[r].passphrase });
  const ro = (r, p = "") => ({ [`${p}TF_STATE_R2_READONLY_ACCESS_KEY_ID`]: s[r].readOnly.accessKeyId, [`${p}TF_STATE_R2_READONLY_SECRET_ACCESS_KEY`]: s[r].readOnly.secretAccessKey, [`${p}TF_STATE_PASSPHRASE`]: s[r].passphrase });
  const e = { AWS_ENDPOINT_URL_S3: endpoint };
  return {
    staging: { ...e, ...rw("staging") },
    "staging-live": { ...e, ...ro("staging") },
    "production-plan": { ...e, ...ro("production"), ...ro("shared", "SHARED_") },
    production: { ...e, ...rw("production"), ...rw("shared", "SHARED_") },
    drift: { ...e, ...ro("staging", "STAGING_"), ...ro("production", "PRODUCTION_"), ...ro("shared", "SHARED_") },
  };
}
const STATE_NAMES = Object.fromEntries(Object.entries(stateSecrets(new Proxy({}, { get: () => ({ readWrite: {}, readOnly: {} }) }), "")).map(([env, m]) => [env, Object.keys(m)]));

/**
 * gh, cf: adapters (see the fakes in the bootstrap suite); state(): runs
 * INFRA-0002's state bootstrap; show(text): shows a secret once; inputs:
 * { accountId, zoneId, endpoint, owner, agent, config: { variables: { env: {..} | repo: {..} }, secrets: { env: {..} } } }.
 */
export async function runBootstrap({ gh, cf, state, show, log = console.log, inputs, rotate = [] }) {
  let changed = 0;
  const driftState = await gh.workflowState("drift.yml");
  if (driftState !== "active") throw new Error(`drift.yml is ${driftState}; enable it first (D-172: a disabled drift check can't report itself)`);

  // D-172: the agent identity, checked before prevent self-review goes on.
  let agent = "";
  if (inputs.agent) {
    let role = await gh.agentRole();
    if (role === null) {
      await gh.inviteAgent();
      changed++;
      role = await gh.agentRole();
    }
    const reviewers = await gh.reviewersByEnv();
    const findings = agentFindings({
      role,
      reviewerOn: Object.entries(reviewers).filter(([, list]) => list.includes(inputs.agent)).map(([env]) => env),
      tokenReadsSecrets: await gh.agentTokenReadsSecrets(),
      tokenIsAdmin: await gh.agentTokenIsAdmin(),
      tokenWritesDeployments: await gh.agentTokenWritesDeployments(),
    });
    if (findings.length) throw new Error(`agent identity: ${findings.join("; ")}`);
    agent = inputs.agent;
    log("agent identity: write, not a reviewer, and its token can't read secrets, write deployments or administer the repo");
  } else {
    log("agent identity: none yet; prevent self-review stays off and D-172's fallback (an accepted risk) holds until the agent account exists");
  }
  const raw = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  await gh.applySettings(resolveSettings(raw, { owner: inputs.owner, agent }));

  const have = {};
  for (const env of ENVIRONMENTS) have[env] = new Set(await gh.secretNames(env));
  const put = async (env, name, value) => {
    if (value === undefined || value === null || value === "") return;
    if (have[env].has(name) && !rotate.includes(name)) return;
    await gh.setSecret(env, name, value);
    have[env].add(name);
    changed++;
  };

  // State credentials and passphrases (INFRA-0002), only while any is missing.
  const stateMissing = ENVIRONMENTS.some((env) => STATE_NAMES[env].some((n) => !have[env].has(n)));
  if (stateMissing) {
    const s = await state();
    const bySecret = stateSecrets(s, inputs.endpoint);
    for (const env of ENVIRONMENTS) for (const [n, v] of Object.entries(bySecret[env])) await put(env, n, v);
    show(`staging's read-only state credential and passphrase, for access-token.sh owner (FU-151); keep them in your password store:\n  AWS_ACCESS_KEY_ID=${s.staging.readOnly.accessKeyId}\n  AWS_SECRET_ACCESS_KEY=${s.staging.readOnly.secretAccessKey}\n  TF_VAR_state_passphrase=${s.staging.passphrase}`);
  } else log("state: every credential and passphrase is already in GitHub; kept");

  // API tokens: minted once; an existing token whose secret is missing is rolled.
  for (const [name, t] of Object.entries(tokenSpecs())) {
    if (have[t.env].has(t.secret) && !rotate.includes(name)) continue;
    const existing = await cf.findToken(name);
    const value = existing ? await cf.rollToken(existing.id) : (await cf.createToken({ name, permissions: t.permissions, expiresInDays: t.expiresInDays })).value;
    await gh.setSecret(t.env, t.secret, value);
    have[t.env].add(t.secret);
    changed++;
  }

  // Ids, and the deploy config's secrets (D-104, FU-108).
  for (const env of ENVIRONMENTS) {
    if (env !== "staging-live") {
      await put(env, "CLOUDFLARE_ACCOUNT_ID", inputs.accountId);
      await put(env, "TF_VAR_zone_id", inputs.zoneId);
    }
    for (const [n, v] of Object.entries(inputs.config?.secrets?.[env] ?? {})) await put(env, n, v);
  }
  const vars = inputs.config?.variables ?? {};
  for (const env of [...ENVIRONMENTS, "repo"]) {
    const existing = new Set(await gh.variableNames(env === "repo" ? null : env));
    for (const [n, v] of Object.entries(vars[env] ?? {})) {
      if (existing.has(n) || v === undefined || v === "") continue;
      await gh.setVariable(env === "repo" ? null : env, n, v);
      changed++;
    }
  }

  // Production's Owner TOTP secret and backup codes: random, shown once (D-170).
  if (!have.production.has("POLYPHONY_OWNER_TOTP_SECRET") || rotate.includes("owner-totp")) {
    const secret = randomTotpSecret();
    const codes = randomBackupCodes();
    await gh.setSecret("production", "POLYPHONY_OWNER_TOTP_SECRET", secret);
    await gh.setSecret("production", "POLYPHONY_OWNER_BACKUP_CODES", JSON.stringify(codes));
    have.production.add("POLYPHONY_OWNER_TOTP_SECRET");
    changed += 2;
    show(`production TOTP secret (enrol it in your authenticator now; it is shown once):\n  ${secret}\nbackup codes (keep them offline; each works once):\n  ${codes.join("\n  ")}`);
  }
  log(changed ? `bootstrap: ${changed} change(s) made` : "bootstrap: nothing to do; everything was already in place");
}

// ------------------------------------------------------------ real adapters

function ghCli(args, input) {
  const r = spawnSync("gh", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  return { status: r.status, out: r.stdout ?? "" };
}
const ghJson = (args) => {
  const r = ghCli(args);
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(" ")} failed`);
  return JSON.parse(r.out || "null");
};

function realGh({ repo, agent, agentToken }) {
  const asAgent = (path, method = "GET", body) =>
    fetch(`https://api.github.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${agentToken}`, Accept: "application/vnd.github+json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  return {
    workflowState: async (file) => ghJson(["api", `repos/${repo}/actions/workflows/${file}`]).state,
    agentRole: async () => {
      const r = ghCli(["api", `repos/${repo}/collaborators/${agent}/permission`]);
      return r.status === 0 ? JSON.parse(r.out).role_name : null;
    },
    inviteAgent: async () => {
      const inv = ghJson(["api", "--method", "PUT", `repos/${repo}/collaborators/${agent}`, "-f", "permission=push"]);
      if (inv?.id) {
        const res = await asAgent(`/user/repository_invitations/${inv.id}`, "PATCH");
        if (res.status !== 204) throw new Error(`the agent account couldn't accept the invitation (${res.status})`);
      }
    },
    reviewersByEnv: async () => {
      const out = {};
      for (const e of ghJson(["api", `repos/${repo}/environments`]).environments ?? []) {
        const rr = (e.protection_rules ?? []).find((r) => r.type === "required_reviewers");
        out[e.name] = (rr?.reviewers ?? []).map((r) => r.reviewer?.login).filter(Boolean);
      }
      return out;
    },
    agentTokenReadsSecrets: async () => probe("read", await asAgent(`/repos/${repo}/environments/production/secrets`)),
    agentTokenIsAdmin: async () => probe("read", await asAgent(`/repos/${repo}/actions/permissions`)),
    // A write probe that can't create anything: the ref is not a valid name,
    // so a token with Deployments write gets 409/422 and one without gets 403
    // (GitHub checks the permission first). probeAnswer maps the rest.
    agentTokenWritesDeployments: async () =>
      probe("write", await asAgent(`/repos/${repo}/deployments`, "POST", { ref: "..polyphony-bootstrap-probe..", environment: "polyphony-bootstrap-probe", auto_merge: false, required_contexts: [] })),
    applySettings: async (desired) => applySettings(desired, repo, (method, path, body) => {
      const args = ["api", "--method", method, path.replace(/^\//, "")];
      if (body !== undefined) args.push("--input", "-");
      const r = ghCli(args, body === undefined ? undefined : JSON.stringify(body));
      if (r.status !== 0) throw new Error(`gh api ${method} ${path} failed`);
      return r.out ? JSON.parse(r.out) : null;
    }),
    secretNames: async (env) => ghJson(["secret", "list", "--repo", repo, "--env", env, "--json", "name"]).map((s) => s.name),
    setSecret: async (env, name, value) => {
      const r = ghCli(["secret", "set", name, "--repo", repo, "--env", env], value);
      if (r.status !== 0) throw new Error(`gh secret set ${name} --env ${env} failed`);
    },
    variableNames: async (env) => ghJson(["variable", "list", "--repo", repo, ...(env ? ["--env", env] : []), "--json", "name"]).map((v) => v.name),
    setVariable: async (env, name, value) => {
      const r = ghCli(["variable", "set", name, "--repo", repo, ...(env ? ["--env", env] : []), "--body", value]);
      if (r.status !== 0) throw new Error(`gh variable set ${name} failed`);
    },
  };
}

function realCf({ token, accountId, zoneId }) {
  const call = async (method, path, body) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (res.status === 404) return null;
    if (!res.ok || json.success === false) throw new Error(`Cloudflare API ${method} ${path.replace(accountId, "<account>").replace(zoneId, "<zone>")} answered ${res.status}`);
    return json.result;
  };
  let groups;
  const permissionGroups = async () => (groups ??= await call("GET", "/user/tokens/permission_groups"));
  const resources = (scope) => (scope === "zone" ? { [`com.cloudflare.api.account.zone.${zoneId}`]: "*" } : { [`com.cloudflare.api.account.${accountId}`]: "*" });
  return {
    permissionGroups,
    getBucket: async (name) => call("GET", `/accounts/${accountId}/r2/buckets/${name}`),
    createBucket: async (name) => call("POST", `/accounts/${accountId}/r2/buckets`, { name }),
    findToken: async (name) => ((await call("GET", "/user/tokens?per_page=50")) ?? []).find((t) => t.name === name) ?? null,
    createToken: async ({ name, permissions, policies, expiresInDays = EXPIRES_IN_DAYS }) => {
      let pol = policies;
      if (!pol) {
        const all = await permissionGroups();
        pol = ["account", "zone"].map((scope) => ({
          effect: "allow",
          resources: resources(scope),
          permission_groups: permissions.filter((p) => p.scope === scope).map((p) => {
            const g = all.find((x) => x.name === p.name);
            if (!g) throw new Error(`permission group not found: ${p.name}`);
            return { id: g.id };
          }),
        })).filter((p) => p.permission_groups.length);
      }
      const expires_on = new Date(Date.now() + expiresInDays * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");
      return call("POST", "/user/tokens", { name, policies: pol, expires_on });
    },
    rollToken: async (id) => call("PUT", `/user/tokens/${id}/value`, {}),
  };
}

function dryRun() {
  const lines = [
    "check drift.yml is enabled (D-172)",
    "check the agent account: invite it with write, accept with the agent token, and confirm it is no reviewer and its token can't read secrets, write deployments or administer the repo",
    "apply development/scripts/repo-settings/settings.json (prevent self-review on only once the agent checks pass)",
    ...plannedSteps(),
    ...Object.entries(tokenSpecs()).map(([n, t]) => `ensure API token ${n} (${t.permissions.length} permissions, ${t.expiresInDays} days) as ${t.env}/${t.secret}`),
    "write each environment's secrets and variables (names in settings.json); keep any already there",
    "generate production TOTP secret and backup codes once; show them once",
    "show staging's read-only state credential and passphrase once (FU-151)",
  ];
  for (const l of lines) console.log(l);
}

async function main(argv) {
  if (argv.includes("--dry-run")) {
    dryRun();
    return 0;
  }
  const rotate = [];
  let configFile = "";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--rotate") rotate.push(argv[++i]);
    else if (argv[i] === "--config") configFile = argv[++i];
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  const e = process.env;
  for (const n of ["BOOTSTRAP_CF_TOKEN", "BOOTSTRAP_ACCOUNT_ID", "BOOTSTRAP_ZONE_ID", "GITHUB_REPOSITORY", "POLYPHONY_REPO_OWNER"]) if (!e[n]) throw new Error(`${n} is not set`);
  const config = configFile ? JSON.parse(readFileSync(configFile, "utf8")) : { variables: {}, secrets: {} };
  const endpoint = `https://${e.BOOTSTRAP_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const cf = realCf({ token: e.BOOTSTRAP_CF_TOKEN, accountId: e.BOOTSTRAP_ACCOUNT_ID, zoneId: e.BOOTSTRAP_ZONE_ID });
  const gh = realGh({ repo: e.GITHUB_REPOSITORY, agent: e.POLYPHONY_AGENT_LOGIN, agentToken: e.BOOTSTRAP_AGENT_TOKEN });
  const state = () => stateBootstrap({ api: cf, s3: r2Client({ endpoint }), accountId: e.BOOTSTRAP_ACCOUNT_ID, log: console.log });
  const show = (text) => console.log(`\n----- shown once -----\n${text}\n----------------------\n`);
  await runBootstrap({ gh, cf, state, show, inputs: { accountId: e.BOOTSTRAP_ACCOUNT_ID, zoneId: e.BOOTSTRAP_ZONE_ID, endpoint, owner: e.POLYPHONY_REPO_OWNER, agent: e.POLYPHONY_AGENT_LOGIN ?? "", config }, rotate });
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (err) {
    console.error(`bootstrap: ${err.message}`);
    process.exit(1);
  }
}
