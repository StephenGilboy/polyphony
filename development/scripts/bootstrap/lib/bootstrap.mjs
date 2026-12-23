#!/usr/bin/env node
// The local bootstrap (INFRA-0004; D-47, D-172, FU-130, FU-150, FU-151): run
// once by Stephen, on his machine, through bootstrap.sh. Idempotent: what
// exists is kept unless --rotate names it. Its core (runBootstrap) takes its
// GitHub, Cloudflare and state adapters as arguments, so it is tested with
// fakes; the real adapters use `gh` (Stephen's admin login), Cloudflare's API
// (one short-lived "Create Additional Tokens" token) and R2's S3 API.
// Secrets go to GitHub on stdin and are shown only through show(), once.
// Each deployed environment's Subject pepper (INFRA-0006, D-206) is made
// here once, never shown, and the Owner SubjectId derived from it (D-207).
// What the retired Tonic step made (TON-0003; retired by TON-0007, D-351)
// is removed here wherever it is found.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrap as stateBootstrap, plannedSteps } from "../../infra/lib/state-bootstrap.mjs";
import { r2Client } from "./s3.mjs";
import { CLAIMS_SEED, randomTotpSecret } from "../../deploy/lib/generated.mjs";
import { applySettings, githubName, resolveSettings } from "../../repo-settings/diff.mjs";
import { PLAN_MIRRORED_VARS, RETIRED } from "../../deploy/lib/config.mjs";
import { PRIVATE_CONFIG } from "../../environments/lib/guard.mjs";
import { abortStagingState, realProbe, rotateStagingState, rotationGh } from "./state-rotation.mjs";
import { hybridKeyProblem } from "../../backup/lib/recovery-keys.mjs";
import { recoveryFindings, runRecoveryKeys } from "./recovery.mjs";
import { PRODUCTION_MAIL_HOST, productionEmailTokenSpec, productionHost, runProductionMail } from "./production-mail.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../..");
const ENVIRONMENTS = ["staging", "staging-live", "production-plan", "production", "drift"];
const EXPIRES_IN_DAYS = 90;

// Cloudflare's permission group names (the API's, not the dashboard's "Edit").
// Queues Write (FUG-0011 PR 3): the storage module makes Fugue's Queue.
// A name the account doesn't list fails the run, naming it.
const STAGING_DEPLOY = [
  ...["Workers Scripts Write", "D1 Write", "Workers KV Storage Write", "Workers R2 Storage Write", "Queues Write", "Access: Apps and Policies Write", "Access: Service Tokens Write", "Access: Organizations, Identity Providers, and Groups Read", "Turnstile Sites Write", "Notifications Write", "Account Settings Read", "Mass URL Redirects Read"].map((name) => ({ name, scope: "account" })),
  ...["Workers Routes Write", "DNS Write", "Email Routing Rules Write", "Zone Read", "Zone Settings Read", "Zone Transform Rules Read", "Sanitize Read", "Dynamic URL Redirects Read", "Origin Read", "Page Rules Read"].map((name) => ({ name, scope: "zone" })),
];
const readForm = (perms) => [...new Map(perms.map((p) => [p.name.replace(/ Write$/, " Read"), { ...p, name: p.name.replace(/ Write$/, " Read") }])).values()];
// Production keeps Notifications Write (OPS-0004): the shared root's
// account-wide alerts are applied by production's job.
// Production alone applies the zone's rate limiting rule (FU-635, D-365);
// staging's token never gets Zone WAF, since the zone may be shared.
const ZONE_WAF = { name: "Zone WAF Write", scope: "zone" };
const PRODUCTION_DEPLOY = [...STAGING_DEPLOY.filter((p) => !/^Access/.test(p.name)), ZONE_WAF];

/**
 * Whether two token policy lists grant the same thing: per effect and
 * resources, the same permission group ids, in any order (OPS-0004).
 */
export function samePolicies(a, b) {
  const key = (list) =>
    list
      .map((p) => JSON.stringify([p.effect, Object.entries(p.resources ?? {}).sort(), (p.permission_groups ?? []).map((g) => g.id).sort()]))
      .sort()
      .join("\n");
  return key(a) === key(b);
}

/**
 * The permissions any token the bootstrap may make names that the account
 * doesn't offer as exactly one group at the permission's scope, sorted
 * (OPS-0004 review, FU-560, #71): checked once, read-only, before the first
 * write, with the same rule as tokenPolicies, so a run never stops partway.
 * Each is "<name> (<scope>)", with the count when there is more than one,
 * and, when none is at that scope, the scopes Cloudflare does offer it at
 * (or that it offers no group by that name), so one run says what to fix.
 */
export function missingPermissionGroups(groups, specs = [...Object.values(tokenSpecs()), emailSetupTokenSpec()]) {
  const wanted = new Map(specs.flatMap((s) => s.permissions.map((p) => [`${p.name}\u0000${p.scope}`, p])));
  const problems = [];
  for (const { name, scope } of wanted.values()) {
    const n = groupsAt(groups ?? [], name, scope).length;
    if (n === 1) continue;
    if (n > 1) {
      problems.push(`${name} (${scope}, ${n} groups)`);
      continue;
    }
    const elsewhere = Object.keys(SCOPE_IDS).filter((s) => s !== scope && groupsAt(groups ?? [], name, s).length > 0);
    problems.push(`${name} (${scope}; ${elsewhere.length ? `Cloudflare offers it at ${elsewhere.join(" and ")} scope` : "Cloudflare offers no group by that name"})`);
  }
  return problems.sort();
}

/** The four API tokens the bootstrap mints, each with an expiry, and where each goes. */
export function tokenSpecs() {
  const spec = (permissions, env, secret) => ({ permissions, env, secret, expiresInDays: EXPIRES_IN_DAYS });
  return {
    "polyphony-deploy-staging": spec(STAGING_DEPLOY, "staging", "CLOUDFLARE_API_TOKEN"),
    "polyphony-deploy-production": spec(PRODUCTION_DEPLOY, "production", "CLOUDFLARE_API_TOKEN"),
    "polyphony-plan-readonly-production": spec(readForm(PRODUCTION_DEPLOY), "production-plan", "CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION"),
    "polyphony-drift-readonly": spec(readForm([...STAGING_DEPLOY, ZONE_WAF]), "drift", "CLOUDFLARE_API_TOKEN_READONLY"),
  };
}

// INFRA-0007 (Dec 10 decision): staging's Email Routing DNS and Email Sending
// subdomain are made here once, with the Owner's token, through a one-off
// token deleted again in the same run. CI's tokens never get these
// permissions: Zone Settings Write on the shared zone would reach production.
export const EMAIL_SETUP_TOKEN = "polyphony-bootstrap-email-staging";
const STAGING_MAIL_HOST = "POLYPHONY_STAGING_MAIL_HOST";
const STAGING_MAIL = "staging-mail";
const DNS_NAME = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?$/;

/**
 * The one-off token, for a day: Zone Settings Write on the zone (routing
 * DNS) and Email Sending Write on the account. Cloudflare offers Email
 * Sending Write at account scope only (Dec 11, 2026: the bootstrap's
 * pre-flight found no zone-scoped group by that name, D-316); it also
 * covers the zone's sending-subdomain calls.
 */
export function emailSetupTokenSpec() {
  return { permissions: [{ name: "Zone Settings Write", scope: "zone" }, { name: "Email Sending Write", scope: "account" }], expiresInDays: 1 };
}

/**
 * Staging's host for the mail set-up: the config's, else the staging
 * environment's variable, else undefined (nothing to set up yet). A host that
 * isn't a plain lower-case DNS name refuses (pre-flight, before any write).
 */
async function stagingMailHost(gh, inputs) {
  const typed = inputs.config?.variables?.staging?.POLYPHONY_STAGING_HOST;
  const host = typed !== undefined && typed !== "" ? typed : await varOf(gh, "staging", "POLYPHONY_STAGING_HOST");
  if (host === undefined || host === "") return undefined;
  if (typeof host !== "string" || !DNS_NAME.test(host)) throw new Error("config: POLYPHONY_STAGING_HOST is not a lower-case DNS name (no scheme, port, path or trailing dot)");
  return host;
}

/**
 * Enables Email Routing's DNS and the Email Sending subdomain on staging's
 * host, each only if missing. Skipped when the staging environment's
 * POLYPHONY_STAGING_MAIL_HOST already names the host (--rotate staging-mail
 * checks again). Refuses when Email Routing is off on the apex: onboarding
 * the apex changes the Owner's real mail and is his (FU-135). The one-off
 * token is deleted on every path. Runs before any GitHub write; returns
 * { changed, record }: the host to record once staging exists, or undefined.
 */
export async function runStagingMail({ gh, cf, log, host, rotate = [] }) {
  if (host === undefined) {
    log("staging mail: no POLYPHONY_STAGING_HOST yet; skipped (INFRA-0007)");
    return { changed: 0, record: undefined };
  }
  if ((await varOf(gh, "staging", STAGING_MAIL_HOST)) === host && !rotate.includes(STAGING_MAIL)) {
    log("staging mail: already set up for staging's host; kept (--rotate staging-mail checks it again)");
    return { changed: 0, record: undefined };
  }
  const spec = emailSetupTokenSpec();
  // A token left by a run that died before its delete: replaced, never reused.
  const left = await cf.findToken(EMAIL_SETUP_TOKEN);
  if (left) await cf.deleteToken(left.id);
  const made = await cf.createToken({ name: EMAIL_SETUP_TOKEN, permissions: spec.permissions, expiresInDays: spec.expiresInDays });
  let changed = 0;
  let failure;
  try {
    const mail = cf.withToken(made.value);
    if (!(await mail.emailRoutingEnabled())) {
      throw new Error("staging mail: Email Routing is not on for the zone's apex; turn it on in the dashboard first (the email-domain onboarding, FU-135), then run the bootstrap again. Nothing else was changed");
    }
    if (!(await mail.routingDnsReady(host))) {
      await mail.enableRoutingDns(host);
      changed++;
    }
    if (!(await mail.sendingSubdomains()).some((d) => d?.name === host)) {
      await mail.addSendingSubdomain(host);
      changed++;
    }
  } catch (e) {
    failure = e;
    throw e;
  } finally {
    try {
      await cf.deleteToken(made.id);
    } catch (e) {
      // Never hide the failure that brought us here; the next run deletes a leftover token first.
      if (failure === undefined) throw e;
      log(`staging mail: couldn't delete the one-off token ${EMAIL_SETUP_TOKEN} (it expires within a day); the next run deletes it`);
    }
  }
  log(`staging mail: Email Routing DNS and the Email Sending subdomain are on for staging's host (${changed} enabled now); the one-off token is deleted`);
  return { changed, record: host };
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

// ------------------------------------------------- the Subject pepper (D-206)

const PEPPER = "POLYPHONY_SUBJECT_PEPPER";
const OWNER_EMAIL = "POLYPHONY_OWNER_EMAIL";
const OWNER_SUBJECT = "POLYPHONY_OWNER_SUBJECT_ID";
/** The environments that deploy, each with its own Subject pepper. */
export const PEPPER_ENVIRONMENTS = ["staging", "production"];
const REMAKE = (env) => `subject-pepper:${env}`;

/**
 * The config and --rotate names the pepper step refuses, before anything
 * changes; and the notes for an empty Owner SubjectId left in an old config.
 * Returns { problems, notes }.
 */
export function subjectConfigFindings(config = {}, rotate = []) {
  const problems = [];
  const notes = [];
  for (const [env, vars] of Object.entries(config.variables ?? {})) {
    if (!Object.hasOwn(vars ?? {}, OWNER_SUBJECT)) continue;
    if (typeof vars[OWNER_SUBJECT] === "string" && vars[OWNER_SUBJECT].trim() === "") notes.push(`${env}: ${OWNER_SUBJECT} in the config is empty and ignored: the bootstrap derives it now (INFRA-0006)`);
    else problems.push(`${env}: ${OWNER_SUBJECT} is in the config; the bootstrap makes it now (INFRA-0006); remove it from your config`);
  }
  for (const [env, secrets] of Object.entries(config.secrets ?? {})) {
    if (Object.hasOwn(secrets ?? {}, PEPPER)) problems.push(`${env}: ${PEPPER} is in the config; the bootstrap makes it, and it never comes from a file (D-206); remove it`);
    if (Object.hasOwn(secrets ?? {}, OWNER_EMAIL) && !PEPPER_ENVIRONMENTS.includes(env)) problems.push(`${env}: ${OWNER_EMAIL} belongs to staging and production only; remove it from ${env}`);
  }
  for (const r of rotate) {
    if ([PEPPER, OWNER_EMAIL, OWNER_SUBJECT].includes(r)) problems.push(`--rotate ${r} is refused: the Subject pepper is never replaced, and the Owner email and SubjectId can't change without it (D-142, D-206; FU-367, FU-368)`);
    else if (/^subject-pepper:/.test(r) && !PEPPER_ENVIRONMENTS.some((e) => r === REMAKE(e))) problems.push(`--rotate ${r} is refused: only ${PEPPER_ENVIRONMENTS.map(REMAKE).join(" or ")}`);
  }
  return { problems, notes };
}

/**
 * One environment's pepper step (pure): { action: "make" | "keep" } or
 * { refuse: reason }. remake: --rotate subject-pepper:<env> was given.
 */
export function planSubjectPepper({ env, hasPepper, hasSubjectId, remake = false, ownerEmailGiven }) {
  const needEmail = (r) => (ownerEmailGiven ? r : { refuse: `${env}: ${OWNER_EMAIL} is not in your config's secrets.${env}; the bootstrap needs it to derive the Owner SubjectId` });
  if (hasPepper && hasSubjectId) {
    if (remake) return { refuse: `${env}: --rotate ${REMAKE(env)} is refused: ${env} has its Subject pepper and Owner SubjectId, and replacing the pepper would orphan every Subject (D-142, D-206); after a leak, re-keying is the Owner's decision (FU-368)` };
    return { action: "keep" };
  }
  if (!hasPepper && !hasSubjectId) {
    if (remake) return { refuse: `${env}: --rotate ${REMAKE(env)} is only for a half-made environment; ${env} has neither, so run without it` };
    return needEmail({ action: "make" });
  }
  const state = hasPepper ? `a Subject pepper but no ${OWNER_SUBJECT}` : `${OWNER_SUBJECT} but no Subject pepper`;
  if (!remake) return { refuse: `${env} is half-made (${state}); nothing was changed. If no deploy has used it, remake it with --rotate ${REMAKE(env)} (see the bootstrap runbook)` };
  return needEmail({ action: "make", remake: true, state });
}

/**
 * Plans, derives and checks every environment's pepper before anything is
 * written (the caller writes later with writeSubjectPeppers). Throws on any
 * refusal. Returns the per-environment results; values stay in memory only.
 */
export async function prepareSubjectPeppers({ gh, derive, confirm, inputs, rotate = [], randomPepper = () => randomBytes(32).toString("base64url") }) {
  const out = {};
  const problems = [];
  // This step runs before the settings create the environments, and GitHub
  // answers 404 when listing a missing environment's secrets or variables:
  // an environment that doesn't exist yet holds neither (so: make). Each one
  // is asked for by name, and only GitHub's 404 means missing; any other
  // answer, and any failed listing, throws here, before anything is written.
  for (const env of PEPPER_ENVIRONMENTS) {
    const { hasPepper, hasSubjectId } = await pepperState(gh, env);
    const typed = inputs.config?.secrets?.[env]?.[OWNER_EMAIL];
    const p = planSubjectPepper({ env, hasPepper, hasSubjectId, remake: rotate.includes(REMAKE(env)), ownerEmailGiven: typeof typed === "string" && typed.trim() !== "" });
    if (p.refuse) problems.push(p.refuse);
    else out[env] = { ...p, typed, planned: { hasPepper, hasSubjectId } };
  }
  if (problems.length) throw new Error(`Subject pepper: ${problems.join("; ")}`);
  for (const [env, p] of Object.entries(out)) {
    if (!p.remake) continue;
    const answer = await confirm(`${env} is half-made (${p.state}). Remaking its Subject pepper is safe only if no deploy has used it. Type "${env}" to remake it: `);
    if (String(answer ?? "").trim() !== env) throw new Error(`Subject pepper: ${env} not confirmed; nothing was changed`);
  }
  for (const [env, p] of Object.entries(out)) {
    if (p.action === "keep") {
      p.subjectId = await gh.variableGet(env, OWNER_SUBJECT);
      continue;
    }
    p.pepper = randomPepper();
    const d = await derive({ pepper: p.pepper, email: p.typed });
    p.email = d.email;
    p.subjectId = d.subject_id;
  }
  const [a, b] = PEPPER_ENVIRONMENTS.map((env) => out[env].subjectId);
  if (a && b && a === b) throw new Error("Subject pepper: staging's and production's Owner SubjectIds are equal; each environment's pepper must be its own (D-206); nothing was changed");
  return out;
}

/** Whether env holds its Subject pepper and Owner SubjectId; a missing environment holds neither. */
async function pepperState(gh, env) {
  if (!(await gh.environmentExists(env))) return { hasPepper: false, hasSubjectId: false };
  return { hasPepper: (await gh.secretNames(env)).includes(PEPPER), hasSubjectId: (await gh.variableNames(env)).includes(OWNER_SUBJECT) };
}

/**
 * Writes each made environment's Owner email (normalised), pepper, then Owner
 * SubjectId, in that order. First, every environment to be made is read again
 * (the settings have created it by now): if its pepper or SubjectId isn't as
 * planned (one that was missing has appeared), nothing is written.
 */
export async function writeSubjectPeppers({ gh, prepared, log }) {
  let changed = 0;
  const problems = [];
  for (const [env, p] of Object.entries(prepared)) {
    if (p.action === "keep") continue;
    const now = await pepperState(gh, env);
    for (const [key, name] of [["hasPepper", PEPPER], ["hasSubjectId", OWNER_SUBJECT]]) {
      if (now[key] && !p.planned?.[key]) problems.push(`${env}: ${name} appeared after the plan read it as missing; it may have been there all along, so it is kept and nothing was made (D-142, D-206); run the bootstrap again`);
      else if (!now[key] && p.planned?.[key]) problems.push(`${env}: ${name} went away after the plan; nothing was made; run the bootstrap again`);
    }
  }
  if (problems.length) throw new Error(`Subject pepper: ${problems.join("; ")}`);
  for (const [env, p] of Object.entries(prepared)) {
    if (p.action === "keep") {
      log(`${env}: Subject pepper and Owner SubjectId kept (the pepper can't be read back; the deploy checks they agree)`);
      continue;
    }
    await gh.setSecret(env, OWNER_EMAIL, p.email);
    await gh.setSecret(env, PEPPER, p.pepper);
    await gh.setVariable(env, OWNER_SUBJECT, p.subjectId);
    changed += 3;
    log(`${env}: Subject pepper made; Owner email stored in its normalised form; ${OWNER_SUBJECT} set (D-206)`);
  }
  return changed;
}

// ---------------------------------- The retired content source (TON-0007)
// TON-0003's Tonic step wrote a public key set into these variables and
// minted these KV tokens; TON-0007 retired it (Tonic signs with its own
// generated pair, D-351). Each run removes whatever of them it finds, so
// the drift check's names hold and no KV write token is left behind.

/** The variables the retired Tonic step wrote, by environment. */
export const RETIRED_TONIC_VARIABLES = {
  staging: ["TF_VAR_tonic_publish_keys"],
  "production-plan": ["TF_VAR_tonic_publish_keys"],
  production: ["TF_VAR_tonic_publish_keys"],
  drift: ["STAGING_TF_VAR_tonic_publish_keys", "PRODUCTION_TF_VAR_tonic_publish_keys"],
};
/** The KV tokens the retired Tonic step minted. */
export const RETIRED_TONIC_TOKENS = ["polyphony-tonic-publish-staging", "polyphony-tonic-publish-production"];
const RETIRED_TONIC_ROTATE = /^(?:tonic-publish|tonic-publish-key):|^polyphony-tonic-publish-/;

/** The config and --rotate names the retired Tonic step leaves: refusals, and notes. */
export function retiredTonicFindings(config = {}, rotate = []) {
  const problems = rotate.filter((r) => RETIRED_TONIC_ROTATE.test(r)).map((r) => `--rotate ${r} is refused: Tonic's publish step is retired; Tonic signs with its own generated key (TON-0007, D-351)`);
  const notes = config?.content_source !== undefined ? ["content source: content_source in the config is ignored; Tonic's Profile is edited through Tonic now (TON-0007, D-351), so remove it from the config"] : [];
  return { problems, notes };
}

/** The production secret that held the bootstrap's backup codes; Fermata makes every set now (FER-0008, D-355). */
export const RETIRED_BACKUP_CODES = "POLYPHONY_OWNER_BACKUP_CODES";

/** --rotate names for the retired backup codes: refusals. */
export function retiredBackupFindings(rotate = []) {
  return rotate.filter((r) => githubName(r) === RETIRED_BACKUP_CODES).map((r) => `--rotate ${r} is refused: backup codes are made only by Fermata, on the Owner's Grants page after an Owner code (FER-0008, D-355)`);
}

/** Removes the retired Tonic variables and tokens it finds; returns how many. */
export async function retireTonicPublish({ gh, cf, log }) {
  let changed = 0;
  for (const [env, names] of Object.entries(RETIRED_TONIC_VARIABLES)) {
    if (!(await gh.environmentExists(env))) continue;
    const have = new Set((await gh.variableNames(env)).map(githubName));
    for (const name of names) {
      if (!have.has(githubName(name))) continue;
      await gh.deleteVariable(env, name);
      log(`${env}: removed the retired variable ${name} (TON-0007)`);
      changed++;
    }
  }
  for (const name of RETIRED_TONIC_TOKENS) {
    const token = await cf.findToken(name);
    if (!token) continue;
    await cf.deleteToken(token.id);
    log(`API token ${name}: deleted; Tonic's publish step that used it is retired (TON-0007)`);
    changed++;
  }
  return changed;
}

async function varOf(repo, env, name) {
  if (repo.environmentExists && !(await repo.environmentExists(env))) return undefined;
  return (await repo.variableNames(env)).includes(name) ? await repo.variableGet(env, name) : undefined;
}

/** The names a minimal build environment keeps: no token, no GitHub or bootstrap name, no target override. */
export function buildEnv(env) {
  const out = {};
  for (const n of ["PATH", "HOME", "CARGO_HOME", "RUSTUP_HOME"]) if (typeof env[n] === "string" && env[n] !== "") out[n] = env[n];
  return out;
}

/**
 * The real derive adapter: builds the subject-id crate once (with only
 * PATH, HOME and the Rust tool homes, and an explicit target dir so no cargo
 * config can move the binary), then runs the built binary with an empty
 * environment and the input on stdin; never in argv or the environment.
 */
export function makeDeriver({ repo = REPO, env = process.env, run = spawnSync } = {}) {
  const targetDir = join(repo, "target");
  let built = false;
  return async ({ pepper, email }) => {
    if (!built) {
      const b = run("cargo", ["build", "--quiet", "--locked", "-p", "subject-id", "--target-dir", targetDir], { cwd: repo, env: buildEnv(env), stdio: ["ignore", "inherit", "inherit"] });
      if (b.error?.code === "ENOENT") throw new Error("Subject pepper: cargo not found; the bootstrap needs the workspace's Rust toolchain (rust-toolchain.toml) to derive the Owner SubjectId; nothing was changed");
      if (b.status !== 0) throw new Error("Subject pepper: cargo build -p subject-id failed (see its output above); nothing was changed");
      built = true;
    }
    const r = run(join(targetDir, "debug", "subject-id"), [], { cwd: repo, env: {}, input: JSON.stringify({ pepper, email }), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    if (r.status !== 0) {
      // The tool writes a reason code only, never its input.
      const reason = String(r.stderr ?? "").split("\n")[0].replace(/^subject-id: /, "").slice(0, 120);
      throw new Error(`Subject pepper: the Owner email was refused or the derivation failed (${reason || "no reason given"}); nothing was changed`);
    }
    const o = JSON.parse(r.stdout);
    if (typeof o?.email !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(String(o?.subject_id))) throw new Error("Subject pepper: the derivation's answer doesn't read; nothing was changed");
    return { email: o.email, subject_id: o.subject_id };
  };
}

/** The Owner's starting TOTP secret, one per environment, and the --rotate name that replaces each (D-330, D-374). */
export const OWNER_TOTP_SECRET = "POLYPHONY_OWNER_TOTP_SECRET";
export const OWNER_TOTP_ENVIRONMENTS = ["staging", "production"];
export const OWNER_TOTP_ROTATE = Object.freeze({ staging: "owner-totp-staging", production: "owner-totp" });
/** The --rotate name that replaces production's claims seed (D-388). */
export const CLAIMS_ROTATE = "claims";

/**
 * gh, cf: adapters (see the fakes in the bootstrap suite; gh.environmentExists(name)
 * says whether an environment exists yet, since the settings create them later); state(): runs
 * INFRA-0002's state bootstrap; show(text): shows a secret once; derive({ pepper,
 * email }) -> { email, subject_id } (makeDeriver); confirm(prompt) -> what
 * Stephen typed; ask(prompt): the same, not echoed; nodeProblem(): why this
 * Node can't make the recovery keys, or null; inputs:
 * { accountId, zoneId, endpoint, owner, agent, config: { variables: { env: {..} | repo: {..} }, secrets: { env: {..} } } }.
 */
export async function runBootstrap({ gh, cf, state, show, derive, confirm, ask, randomPepper, nodeProblem = hybridKeyProblem, log = console.log, inputs, rotate = [] }) {
  let changed = 0;
  // A Node that can't make the recovery keys stops here, not at their step near the end (D-437).
  const np = nodeProblem();
  if (np !== null) throw new Error(np);
  // The Subject pepper's config rules, before anything changes (INFRA-0006).
  const sc = subjectConfigFindings(inputs.config, rotate);
  if (sc.problems.length) throw new Error(`config: ${sc.problems.join("; ")}`);
  // The retired Tonic step's --rotate names and config entry (TON-0007), before anything changes.
  const tc = retiredTonicFindings(inputs.config, rotate);
  if (tc.problems.length) throw new Error(`config: ${tc.problems.join("; ")}`);
  const bc = retiredBackupFindings(rotate);
  if (bc.length) throw new Error(`config: ${bc.join("; ")}`);
  const rc = recoveryFindings(inputs.config, rotate);
  if (rc.length) throw new Error(`config: ${rc.join("; ")}`);
  for (const n of [...sc.notes, ...tc.notes]) log(n);
  // Every token's permission groups, read-only, before any write.
  const missingGroups = missingPermissionGroups(await cf.permissionGroups());
  if (missingGroups.length) throw new Error(`Cloudflare doesn't offer exactly one permission group at the needed scope for each of these, so their tokens can't be made or checked; nothing was changed: ${missingGroups.join(", ")}`);
  const mailHost = await stagingMailHost(gh, inputs);
  const driftState = await gh.workflowState("drift.yml");
  if (driftState !== "active") throw new Error(`drift.yml is ${driftState}; enable it first (D-172: a disabled drift check can't report itself)`);
  // Staging's mail (INFRA-0007), before any GitHub write: its apex check refuses first.
  const mail = await runStagingMail({ gh, cf, log, host: mailHost, rotate });
  changed += mail.changed;
  // Plan, derive and compare every environment's pepper before any write.
  const peppers = await prepareSubjectPeppers({ gh, derive, confirm, inputs, rotate, ...(randomPepper ? { randomPepper } : {}) });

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

  // Names as GitHub keeps them (capitals), so TF_VAR_zone_id is found as TF_VAR_ZONE_ID.
  const have = {};
  for (const env of ENVIRONMENTS) {
    const names = new Set((await gh.secretNames(env)).map(githubName));
    have[env] = { has: (n) => names.has(githubName(n)), add: (n) => names.add(githubName(n)), drop: (n) => names.delete(githubName(n)) };
  }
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
  // An existing token minted under an older spec gets the spec's permissions
  // first, its value kept (OPS-0004: production's gains Notifications Write).
  for (const [name, t] of Object.entries(tokenSpecs())) {
    const existing = await cf.findToken(name);
    if (existing && (await cf.ensureTokenPermissions(existing.id, t.permissions))) {
      log(`API token ${name}: permissions brought in line with its spec; its value is kept`);
      changed++;
    }
    if (have[t.env].has(t.secret) && !rotate.includes(name)) continue;
    const value = existing ? await cf.rollToken(existing.id, { expiresInDays: t.expiresInDays }) : (await cf.createToken({ name, permissions: t.permissions, expiresInDays: t.expiresInDays })).value;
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
    // The Owner email has one writer: the Subject pepper step, below.
    // The private settings have one too: private-config.sh (D-428).
    for (const [n, v] of Object.entries(inputs.config?.secrets?.[env] ?? {})) if (n !== OWNER_EMAIL && !PRIVATE_CONFIG.includes(githubName(n))) await put(env, n, v);
  }
  // A retired secret goes once its replacement is in that environment
  // (OPS-0004: TF_VAR_access_alert_emails became TF_VAR_alert_emails), so
  // the drift check's "no extra names" holds and the old name can't come back.
  for (const env of ENVIRONMENTS) {
    for (const [old, replacement] of Object.entries(RETIRED)) {
      if (!have[env].has(old) || !have[env].has(replacement)) continue;
      await gh.deleteSecret(env, old);
      have[env].drop(old);
      log(`${env}: removed the retired secret ${old} (${replacement} replaces it)`);
      changed++;
    }
  }
  const vars = inputs.config?.variables ?? {};
  for (const env of [...ENVIRONMENTS, "repo"]) {
    const existing = new Set((await gh.variableNames(env === "repo" ? null : env)).map(githubName));
    // D-428: a private setting is never written from this config, whatever an older one says.
    const isPrivate = Object.keys({ ...vars[env], ...inputs.config?.secrets?.[env] }).filter((n) => PRIVATE_CONFIG.includes(githubName(n)));
    if (isPrivate.length) log(`${env}: skipped ${isPrivate.map(githubName).join(", ")} in your config: development/scripts/deploy/private-config.sh stores the private settings (D-428); remove them from your config`);
    for (const [n, v] of Object.entries(vars[env] ?? {})) {
      if (PRIVATE_CONFIG.includes(githubName(n))) continue;
      if (githubName(n) === OWNER_SUBJECT || existing.has(githubName(n)) || v === undefined || v === "") continue;
      // D-373: production-plan's copy of production's variables comes only from production (the mirror step, below).
      if (env === "production-plan" && PLAN_MIRRORED_VARS.includes(githubName(n))) continue;
      await gh.setVariable(env === "repo" ? null : env, n, v);
      changed++;
    }
  }

  // The host staging's mail was set up for, now that staging exists (INFRA-0007).
  if (mail.record !== undefined) {
    await gh.setVariable("staging", STAGING_MAIL_HOST, mail.record);
    changed++;
  }

  // Each deployed environment's Subject pepper, Owner email and Owner SubjectId (D-206).
  changed += await writeSubjectPeppers({ gh, prepared: peppers, log });

  // What the retired Tonic step made, wherever it is found (TON-0007).
  changed += await retireTonicPublish({ gh, cf, log });

  // The bootstrap's old backup codes: Fermata makes every set (FER-0008, D-355), so a copy here has no use.
  if (have.production.has(RETIRED_BACKUP_CODES)) {
    await gh.deleteSecret("production", RETIRED_BACKUP_CODES);
    have.production.drop(RETIRED_BACKUP_CODES);
    log(`production: removed the retired secret ${RETIRED_BACKUP_CODES}; Fermata makes backup codes on the Owner's Grants page (FER-0008, D-355)`);
    changed++;
  }

  // Each environment's Owner TOTP secret: random, shown once (D-170, D-374), never derived.
  // Backup codes come from Fermata (D-355).
  for (const env of OWNER_TOTP_ENVIRONMENTS) {
    const name = OWNER_TOTP_ROTATE[env];
    if (have[env].has(OWNER_TOTP_SECRET) && !rotate.includes(name)) continue;
    const secret = randomTotpSecret();
    await gh.setSecret(env, OWNER_TOTP_SECRET, secret);
    have[env].add(OWNER_TOTP_SECRET);
    changed++;
    show(`${env} TOTP secret (enrol it in your authenticator now, named for ${env}; it is shown once):\n  ${secret}\nbackup codes: make a set on Fermata's Grants page (${env}'s /oauth/grants, under "Backup codes") once the next ${env} deploy has put this secret, and keep them offline`);
    // FU-703: the next deploy puts it into Fermata (its source fingerprint changes); until then Fermata takes the old one.
    if (rotate.includes(name)) log(`${env} TOTP: Fermata takes codes from the old secret until the next ${env} deploy${env === "production" ? " is approved" : " runs"}, and from the new one only after; keep the old authenticator entry until then (FU-703)`);
  }
  // Production's claims seed (FUG-0011, D-388): 32 random bytes, production's only (never
  // production-plan, drift or staging), never shown; kept unless --rotate claims.
  if (!have.production.has(CLAIMS_SEED) || rotate.includes(CLAIMS_ROTATE)) {
    const rotating = have.production.has(CLAIMS_SEED);
    await gh.setSecret("production", CLAIMS_SEED, randomBytes(32).toString("base64url"));
    have.production.add(CLAIMS_SEED);
    changed++;
    log(
      rotating
        ? `production claims seed: replaced (never shown); nothing changes until an approved production run, which writes the new claims pair to Cadence and every deployed Motif; after a leak, start one with workflow_dispatch on main (D-388)`
        : `production claims seed: made (never shown); the next approved production run writes the claims pair to Cadence and every deployed Motif (D-388)`,
    );
  }
  // Each environment's recovery keys, signing root and their public halves (OPS-0005, D-397).
  changed += await runRecoveryKeys({ gh, have, show, ask, log });
  // Last, after every production write (the variables, the mail host, the pepper step's SubjectId).
  changed += await mirrorProductionVariables({ gh, log });
  log(changed ? `bootstrap: ${changed} change(s) made` : "bootstrap: nothing to do; everything was already in place");
}

/**
 * D-373: production-plan's copy of production's variables, for the release
 * dry run before the approval. Source: production's live values (never the
 * config); each name is set when missing, overwritten when it differs and
 * deleted when production doesn't have it, so the copy matches and no stale
 * name lingers. The one exception to "the bootstrap never overwrites an
 * existing variable", and only for production-plan. Logs names, never a
 * value. Touches no other environment. -> the number of changes.
 */
export async function mirrorProductionVariables({ gh, log, names = PLAN_MIRRORED_VARS }) {
  const inProduction = new Set((await gh.variableNames("production")).map(githubName));
  const inPlan = new Set((await gh.variableNames("production-plan")).map(githubName));
  let changed = 0;
  for (const n of names) {
    if (!inProduction.has(n)) {
      if (!inPlan.has(n)) continue;
      await gh.deleteVariable("production-plan", n);
      log(`production-plan: removed ${n}; production doesn't have it (D-373)`);
      changed++;
      continue;
    }
    const v = await gh.variableGet("production", n);
    if (inPlan.has(n) && (await gh.variableGet("production-plan", n)) === v) continue;
    await gh.setVariable("production-plan", n, v);
    log(`production-plan: ${inPlan.has(n) ? "updated" : "set"} ${n} from production's value (D-373)`);
    changed++;
  }
  return changed;
}

// ------------------------------------------------------------ real adapters

function ghCli(args, input) {
  const r = spawnSync("gh", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  return { status: r.status, out: r.stdout ?? "" };
}

// GitHub's page size limit; a list read page by page until a short page.
const PER_PAGE = 100;
const MAX_PAGES = 100;

/**
 * The real GitHub adapter, through `gh` (Stephen's admin login). run(args,
 * input) -> { status, out } is ghCli; the tests pass a fake.
 */
export function realGh({ repo, agent, agentToken, owner, run = ghCli }) {
  const ghJson = (args) => {
    const r = run(args);
    if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(" ")} failed`);
    return JSON.parse(r.out || "null");
  };
  const environmentsPages = () => {
    const all = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const list = ghJson(["api", `repos/${repo}/environments?per_page=${PER_PAGE}&page=${page}`])?.environments;
      if (!Array.isArray(list)) throw new Error("gh api environments: the answer doesn't read");
      all.push(...list);
      if (list.length < PER_PAGE) return all;
    }
    throw new Error(`gh api environments: more than ${MAX_PAGES} pages`);
  };
  const asAgent = (path, method = "GET", body) =>
    fetch(`https://api.github.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${agentToken}`, Accept: "application/vnd.github+json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  return {
    workflowState: async (file) => ghJson(["api", `repos/${repo}/actions/workflows/${file}`]).state,
    agentRole: async () => {
      const r = run(["api", `repos/${repo}/collaborators/${agent}/permission`]);
      return r.status === 0 ? JSON.parse(r.out).role_name : null;
    },
    inviteAgent: async () => {
      const inv = ghJson(["api", "--method", "PUT", `repos/${repo}/collaborators/${agent}`, "-f", "permission=push"]);
      if (inv?.id) {
        const res = await asAgent(`/user/repository_invitations/${inv.id}`, "PATCH");
        if (res.status !== 204) throw new Error(`the agent account couldn't accept the invitation (${res.status})`);
      }
    },
    // Asked by name, never read from a list (which pages): only GitHub's 404
    // means missing; any other answer throws (INFRA-0006 round 2).
    environmentExists: async (name) => {
      const r = run(["api", "--include", `repos/${repo}/environments/${encodeURIComponent(name)}`]);
      const [head = "", body = ""] = String(r.out ?? "").split(/\r?\n\r?\n/, 2);
      const code = Number(/^HTTP\/\S+ (\d{3})\b/.exec(head)?.[1] ?? 0);
      if (code === 404) return false;
      if (code === 200 && r.status === 0) {
        let got;
        try {
          got = JSON.parse(body)?.name;
        } catch {
          // falls through to the refusal below
        }
        if (got === name) return true;
      }
      throw new Error(`couldn't tell whether the ${name} environment exists (${code ? `GitHub answered ${code}` : "gh gave no HTTP status"}); nothing was changed`);
    },
    reviewersByEnv: async () => {
      const out = {};
      for (const e of environmentsPages()) {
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
      const r = run(args, body === undefined ? undefined : JSON.stringify(body));
      if (r.status !== 0) throw new Error(`gh api ${method} ${path} failed`);
      return r.out ? JSON.parse(r.out) : null;
    }),
    secretNames: async (env) => ghJson(["secret", "list", "--repo", repo, "--env", env, "--json", "name"]).map((s) => s.name),
    setSecret: async (env, name, value) => {
      const r = run(["secret", "set", name, "--repo", repo, "--env", env], value);
      if (r.status !== 0) throw new Error(`gh secret set ${name} --env ${env} failed`);
    },
    deleteSecret: async (env, name) => {
      const r = run(["secret", "delete", name, "--repo", repo, "--env", env]);
      if (r.status !== 0) throw new Error(`gh secret delete ${name} --env ${env} failed`);
    },
    variableNames: async (env) => ghJson(["variable", "list", "--repo", repo, ...(env ? ["--env", env] : []), "--json", "name"]).map((v) => v.name),
    variableGet: async (env, name) => {
      const r = run(["variable", "get", name, "--repo", repo, "--env", env]);
      if (r.status !== 0) throw new Error(`gh variable get ${name} --env ${env} failed`);
      // gh adds one newline; anything else is the value's own (D-373: the mirror copies it exactly, so both jobs fingerprint alike).
      return r.out.replace(/\n$/, "");
    },
    setVariable: async (env, name, value) => {
      const r = run(["variable", "set", name, "--repo", repo, ...(env ? ["--env", env] : []), "--body", value]);
      if (r.status !== 0) throw new Error(`gh variable set ${name} failed`);
    },
    deleteVariable: async (env, name) => {
      const r = run(["variable", "delete", name, "--repo", repo, "--env", env]);
      if (r.status !== 0) throw new Error(`gh variable delete ${name} --env ${env} failed`);
    },
  };
}

// Cloudflare lists some permission names twice, once per scope (for example
// "Access: Apps and Policies Write", zone first, then account), and a group
// of the wrong scope in a policy grants nothing. So each permission is
// matched by its name and its policy's scope, and must match exactly one.
const SCOPE_IDS = { account: "com.cloudflare.api.account", zone: "com.cloudflare.api.account.zone" };

/** The account's permission groups with this name that apply at this scope (a policy's scope must be among a group's scopes). */
function groupsAt(groups, name, scope) {
  return groups.filter((g) => g?.name === name && Array.isArray(g?.scopes) && g.scopes.includes(SCOPE_IDS[scope]));
}

/** The token's policies: one per scope, each holding that scope's groups. */
export function tokenPolicies(permissions, groups, { accountId, zoneId }) {
  const resources = { account: { [`${SCOPE_IDS.account}.${accountId}`]: "*" }, zone: { [`${SCOPE_IDS.zone}.${zoneId}`]: "*" } };
  return ["account", "zone"].map((scope) => ({
    effect: "allow",
    resources: resources[scope],
    permission_groups: permissions.filter((p) => p.scope === scope).map((p) => {
      const found = groupsAt(groups, p.name, scope);
      if (found.length === 0) throw new Error(`permission group not found: no ${scope}-scoped permission group named ${p.name}`);
      if (found.length > 1) throw new Error(`permission group ambiguous: ${found.length} ${scope}-scoped permission groups named ${p.name}`);
      return { id: found[0].id };
    }),
  })).filter((p) => p.permission_groups.length);
}

const expiresOn = (days) => new Date(Date.now() + days * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");

/** Cloudflare's API, as the bootstrap uses it; `fetch` is injectable for tests. */
export function realCf({ token, accountId, zoneId, fetch = globalThis.fetch }) {
  const call = async (method, path, body) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (res.status === 404) return null;
    if (!res.ok || json.success === false) throw new Error(`Cloudflare API ${method} ${path.replace(accountId, "<account>").replace(zoneId, "<zone>")} answered ${res.status}`);
    return json.result;
  };
  let groups;
  const permissionGroups = async () => (groups ??= await call("GET", "/user/tokens/permission_groups"));
  // One lookup for minting and for bringing a token in line: by name and scope (tokenPolicies).
  const policiesFor = async (permissions) => tokenPolicies(permissions, await permissionGroups(), { accountId, zoneId });
  // INFRA-0007: the zone's mail calls, with another token (the one-off one).
  const withToken = (value) => {
    const other = realCf({ token: value, accountId, zoneId, fetch });
    return other.mail;
  };
  const z = `/zones/${zoneId}/email`;
  const mail = {
    emailRoutingEnabled: async () => (await call("GET", `${z}/routing`))?.enabled === true,
    // Ready when Cloudflare lists the subdomain's records and none is missing.
    routingDnsReady: async (name) => {
      const r = await call("GET", `${z}/routing/dns?subdomain=${encodeURIComponent(name)}`);
      return r !== null && typeof r === "object" && !Array.isArray(r) && Array.isArray(r.errors) && r.errors.length === 0 && Array.isArray(r.record) && r.record.length > 0;
    },
    enableRoutingDns: async (name) => call("POST", `${z}/routing/dns`, { name }),
    sendingSubdomains: async () => {
      const r = await call("GET", `${z}/sending/subdomains`);
      return Array.isArray(r) ? r : [];
    },
    addSendingSubdomain: async (name) => call("POST", `${z}/sending/subdomains`, { name }),
  };
  return {
    mail,
    withToken,
    deleteToken: async (id) => call("DELETE", `/user/tokens/${id}`),
    permissionGroups,
    getBucket: async (name) => call("GET", `/accounts/${accountId}/r2/buckets/${name}`),
    createBucket: async (name) => call("POST", `/accounts/${accountId}/r2/buckets`, { name }),
    findToken: async (name) => ((await call("GET", "/user/tokens?per_page=50")) ?? []).find((t) => t.name === name) ?? null,
    createToken: async ({ name, permissions, policies, expiresInDays = EXPIRES_IN_DAYS }) => {
      const pol = policies ?? (await policiesFor(permissions));
      return call("POST", "/user/tokens", { name, policies: pol, expires_on: expiresOn(expiresInDays) });
    },
    // OPS-0004: brings an existing token's policies in line with its spec
    // (name, status, conditions and expiry kept; the value never changes).
    // true when it changed them.
    ensureTokenPermissions: async (id, permissions) => {
      const t = await call("GET", `/user/tokens/${id}`);
      if (!t) throw new Error("Cloudflare API GET /user/tokens/<id> found no token to check");
      const want = await policiesFor(permissions);
      if (samePolicies(t.policies ?? [], want)) return false;
      const { name, status, condition, not_before, expires_on } = t;
      await call("PUT", `/user/tokens/${id}`, { name, policies: want, status, ...(condition ? { condition } : {}), ...(not_before ? { not_before } : {}), ...(expires_on ? { expires_on } : {}) });
      return true;
    },
    // Rolling the value alone keeps the old expires_on, so the token is first
    // updated (same name, policies and conditions) with a fresh expiry.
    rollToken: async (id, { expiresInDays = EXPIRES_IN_DAYS } = {}) => {
      const t = await call("GET", `/user/tokens/${id}`);
      if (!t) throw new Error("Cloudflare API GET /user/tokens/<id> found no token to roll");
      const { name, policies, status, condition, not_before } = t;
      await call("PUT", `/user/tokens/${id}`, { name, policies, status, ...(condition ? { condition } : {}), ...(not_before ? { not_before } : {}), expires_on: expiresOn(expiresInDays) });
      return call("PUT", `/user/tokens/${id}/value`, {});
    },
  };
}

/**
 * Whether the arguments ask for the staging state rotation: "rotate",
 * "abort" or null. It runs alone, so it refuses any other --rotate name,
 * and --abort means nothing without it (OPS-0009).
 */
export function stagingStateRun(rotate, abort) {
  if (!rotate.includes("staging-state")) {
    if (abort) throw new Error("--abort goes only with --rotate staging-state");
    return null;
  }
  if (rotate.length > 1) throw new Error("--rotate staging-state runs alone; run the other --rotate names separately");
  return abort ? "abort" : "rotate";
}

/** Asks for a value without echoing it (a resume's stored values, a saved recovery key). */
async function askHidden(prompt) {
  const r = spawnSync("bash", ["-c", 'read -r -s -p "$1: " v </dev/tty; echo >/dev/tty; printf "%s" "$v"', "ask", prompt], { stdio: ["inherit", "pipe", "inherit"], encoding: "utf8" });
  if (r.status !== 0) throw new Error("couldn't read from the terminal");
  return r.stdout;
}

function dryRun() {
  // The run itself checks this first too, so a dry run finds it days ahead (D-437).
  const np = hybridKeyProblem();
  if (np !== null) throw new Error(np);
  const lines = [
    "check drift.yml is enabled (D-172)",
    `with POLYPHONY_STAGING_HOST known: once, through a one-off token (${emailSetupTokenSpec().permissions.map((p) => p.name).join(", ")}; deleted in the same run), enable Email Routing DNS and the Email Sending subdomain on staging's host, refusing if Email Routing is off on the apex (FU-135); record the host as staging's ${STAGING_MAIL_HOST} (INFRA-0007)`,
    "check the agent account: invite it with write, accept with the agent token, and confirm it is no reviewer and its token can't read secrets, write deployments or administer the repo",
    "apply development/scripts/repo-settings/settings.json (prevent self-review on only once the agent checks pass)",
    ...plannedSteps(),
    ...Object.entries(tokenSpecs()).map(([n, t]) => `ensure API token ${n} (${t.permissions.length} permissions, ${t.expiresInDays} days) as ${t.env}/${t.secret}; an existing one's permissions are brought in line, its value kept`),
    "write each environment's secrets and variables (names in settings.json); keep any already there; remove a retired secret once its replacement is there (TF_VAR_access_alert_emails, OPS-0004)",
    "make staging's and production's Subject pepper once each (32 random bytes; never shown), store the Owner email in its normalised form, and set POLYPHONY_OWNER_SUBJECT_ID from them with cargo's subject-id (D-206, D-207); keep both on a re-run",
    `delete production's retired ${RETIRED_BACKUP_CODES} if it is still there (Fermata makes backup codes, D-355)`,
    "generate staging's and production's Owner TOTP secret once each (random; never derived); show each once; --rotate owner-totp-staging or owner-totp replaces one (D-374)",
    `make production's ${CLAIMS_SEED} once (32 random bytes; production only; never shown); --rotate claims replaces it, and the next approved production run writes the new claims pair (D-388)`,
    "make staging's and production's recovery keys once each, or replace a pair of the older kind (D-397, D-437): yours is shown once and must be pasted back before anything is stored; GitHub's and the backup signing root go to that environment's secrets, never shown, and their public halves to variables (drift gets a copy)",
    `remove what the retired Tonic step made, where found: the variables ${[...new Set(Object.values(RETIRED_TONIC_VARIABLES).flat())].join(", ")} and the API tokens ${RETIRED_TONIC_TOKENS.join(", ")} (TON-0007)`,
    "show staging's read-only state credential and passphrase once (FU-151)",
    `--onboard-production-mail, alone (CAD-0005, FU-135): read production's host's MX, SPF and DMARC from public DNS and refuse without a DMARC record; unless its Email Sending records are already in public DNS, onboard it through a one-off token (${productionEmailTokenSpec().permissions.map((p) => p.name).join(", ")}; deleted in the same run); read the three again and stop if any changed; record the host as production's ${PRODUCTION_MAIL_HOST}`,
    "--rotate staging-state, alone (OPS-0009, D-317): roll staging's read-only state token into staging-live and drift and make the next passphrase (each shown once), dispatch state-rotate.yml, check here that the new pair reads staging's state, promote the passphrase (staging-live, drift, then staging), and dispatch drift.yml and deploy.yml; a re-run resumes, --abort re-encrypts back",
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
  let abort = false;
  let productionMail = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--rotate") rotate.push(argv[++i]);
    else if (argv[i] === "--config") configFile = argv[++i];
    else if (argv[i] === "--abort") abort = true;
    else if (argv[i] === "--onboard-production-mail") productionMail = true;
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (productionMail && (rotate.length || abort)) throw new Error("--onboard-production-mail runs alone (with --config at most); run the other steps separately");
  const stagingState = stagingStateRun(rotate, abort);
  const e = process.env;
  for (const n of ["BOOTSTRAP_CF_TOKEN", "BOOTSTRAP_ACCOUNT_ID", "BOOTSTRAP_ZONE_ID", "GITHUB_REPOSITORY", "POLYPHONY_REPO_OWNER"]) if (!e[n]) throw new Error(`${n} is not set`);
  const config = configFile ? JSON.parse(readFileSync(configFile, "utf8")) : { variables: {}, secrets: {} };
  const endpoint = `https://${e.BOOTSTRAP_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const cf = realCf({ token: e.BOOTSTRAP_CF_TOKEN, accountId: e.BOOTSTRAP_ACCOUNT_ID, zoneId: e.BOOTSTRAP_ZONE_ID });
  const gh = realGh({ repo: e.GITHUB_REPOSITORY, agent: e.POLYPHONY_AGENT_LOGIN, agentToken: e.BOOTSTRAP_AGENT_TOKEN, owner: e.POLYPHONY_REPO_OWNER });
  const state = () => stateBootstrap({ api: cf, s3: r2Client({ endpoint }), accountId: e.BOOTSTRAP_ACCOUNT_ID, log: console.log });
  const show = (text) => console.log(`\n----- shown once -----\n${text}\n----------------------\n`);
  const confirm = async (prompt) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await rl.question(prompt);
    } finally {
      rl.close();
    }
  };
  if (productionMail) {
    // CAD-0005 (FU-135): production's mail onboarding runs alone, not the whole bootstrap.
    const variableOf = (env, name) => varOf(gh, env, name);
    const host = await productionHost({ config, variableOf });
    const r = await runProductionMail({ cf, host, variableOf, setVariable: (env, name, value) => gh.setVariable(env, name, value) });
    console.log(`production mail: done (${r.changed} change${r.changed === 1 ? "" : "s"})`);
    return 0;
  }
  if (stagingState) {
    // OPS-0009: the staging state rotation runs alone, not the whole bootstrap.
    const g = { ...gh, ...rotationGh({ repo: e.GITHUB_REPOSITORY }) };
    const ports = { gh: g, cf, s3: r2Client({ endpoint }), probe: realProbe({ endpoint }), endpoint, ask: askHidden, show, log: console.log, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
    const result = stagingState === "abort" ? await abortStagingState(ports) : await rotateStagingState(ports);
    for (const l of result.lines) console.log(l);
    return result.ok ? 0 : 1;
  }
  await runBootstrap({ gh, cf, state, show, derive: makeDeriver(), confirm, ask: askHidden, inputs: { accountId: e.BOOTSTRAP_ACCOUNT_ID, zoneId: e.BOOTSTRAP_ZONE_ID, endpoint, owner: e.POLYPHONY_REPO_OWNER, agent: e.POLYPHONY_AGENT_LOGIN ?? "", config }, rotate });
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
