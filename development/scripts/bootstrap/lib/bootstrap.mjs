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
// Tonic's publish key pairs and KV tokens (TON-0003, D-231) are made here
// and written straight into the content source, named only in the config.
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrap as stateBootstrap, plannedSteps } from "../../infra/lib/state-bootstrap.mjs";
import { r2Client } from "./s3.mjs";
import { randomBackupCodes, randomTotpSecret } from "../../deploy/lib/generated.mjs";
import { applySettings, githubName, resolveSettings } from "../../repo-settings/diff.mjs";
import { RETIRED } from "../../deploy/lib/config.mjs";
import { abortStagingState, realProbe, rotateStagingState, rotationGh } from "./state-rotation.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../..");
const ENVIRONMENTS = ["staging", "staging-live", "production-plan", "production", "drift"];
const EXPIRES_IN_DAYS = 90;

// Cloudflare's permission group names (the API's, not the dashboard's "Edit").
// A name the account doesn't list fails the run, naming it.
const STAGING_DEPLOY = [
  ...["Workers Scripts Write", "D1 Write", "Workers KV Storage Write", "Workers R2 Storage Write", "Access: Apps and Policies Write", "Access: Service Tokens Write", "Access: Organizations, Identity Providers, and Groups Read", "Turnstile Sites Write", "Notifications Write", "Account Settings Read", "Mass URL Redirects Read"].map((name) => ({ name, scope: "account" })),
  ...["Workers Routes Write", "DNS Write", "Email Routing Rules Write", "Zone Read", "Zone Settings Read", "Zone Transform Rules Read", "Sanitize Read", "Dynamic URL Redirects Read", "Origin Read", "Page Rules Read"].map((name) => ({ name, scope: "zone" })),
];
const readForm = (perms) => [...new Map(perms.map((p) => [p.name.replace(/ Write$/, " Read"), { ...p, name: p.name.replace(/ Write$/, " Read") }])).values()];
// Production keeps Notifications Write (OPS-0004): the shared root's
// account-wide alerts are applied by production's job.
const PRODUCTION_DEPLOY = STAGING_DEPLOY.filter((p) => !/^Access/.test(p.name));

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
export function missingPermissionGroups(groups, specs = [...Object.values(tokenSpecs()), ...Object.values(tonicTokenSpecs()), emailSetupTokenSpec()]) {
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
    "polyphony-drift-readonly": spec(readForm(STAGING_DEPLOY), "drift", "CLOUDFLARE_API_TOKEN_READONLY"),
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

// ------------------------------------- Tonic's publish keys (TON-0003, D-231)

/** The environments that publish a Profile, each with its own key pair and KV token. */
export const TONIC_ENVIRONMENTS = ["staging", "production"];
// Polyphony's environments that plan each root, so get its public key set.
// Each copy is [environment, variable]: the drift check plans both roots, so
// it holds each one's under the root's prefix (TON-0005 PR 2b, FU-421).
const TONIC_ROOT_ENVIRONMENTS = {
  staging: [["staging", "TF_VAR_tonic_publish_keys"], ["drift", "STAGING_TF_VAR_tonic_publish_keys"]],
  production: [["production-plan", "TF_VAR_tonic_publish_keys"], ["production", "TF_VAR_tonic_publish_keys"], ["drift", "PRODUCTION_TF_VAR_tonic_publish_keys"]],
};
const TONIC = {
  seed: "TONIC_PUBLISH_PRIVATE_KEY",
  kid: "TONIC_PUBLISH_KID",
  set: "TONIC_PUBLISH_VERIFYING_KEYS",
  stagingSet: "TONIC_STAGING_VERIFYING_KEYS",
  token: "CLOUDFLARE_KV_TOKEN",
  account: "CLOUDFLARE_ACCOUNT_ID",
  tfVar: "TF_VAR_tonic_publish_keys",
};
const CONTENT_SOURCE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const tonicToken = (env) => `polyphony-tonic-publish-${env}`;

/** The KV tokens the Tonic step mints, one per environment, each with an expiry (D-232). */
export function tonicTokenSpecs() {
  return Object.fromEntries(TONIC_ENVIRONMENTS.map((env) => [tonicToken(env), { env, permissions: [{ name: "Workers KV Storage Write", scope: "account" }], expiresInDays: EXPIRES_IN_DAYS }]));
}

/** What --rotate asks of the Tonic step for env: { key, token }. */
function tonicRotation(rotate, env) {
  const both = rotate.includes(`tonic-publish:${env}`);
  return { key: both || rotate.includes(`tonic-publish-key:${env}`), token: both || rotate.includes(tonicToken(env)) };
}

/** The config and --rotate names the Tonic step refuses, before anything changes. */
export function tonicConfigFindings(config = {}, rotate = []) {
  const problems = [];
  const cs = config?.content_source;
  if (cs !== undefined && !(typeof cs === "string" && CONTENT_SOURCE.test(cs))) problems.push("content_source must be the content source's owner/name, as GitHub spells it");
  for (const r of rotate) {
    const m = /^(?:tonic-publish|tonic-publish-key):(.*)$/.exec(r) ?? /^polyphony-tonic-publish-(.*)$/.exec(r);
    if (!m) continue;
    if (!TONIC_ENVIRONMENTS.includes(m[1])) problems.push(`--rotate ${r} is refused: Tonic's publish keys and tokens exist for ${TONIC_ENVIRONMENTS.join(" and ")} only`);
    else if (cs === undefined) problems.push(`--rotate ${r} needs content_source in the config (D-231)`);
  }
  return problems;
}

function nextKid(env, kid) {
  const n = Number(new RegExp(`^tonic-${env}-(\\d+)$`).exec(kid ?? "")?.[1] ?? 0);
  return `tonic-${env}-${n + 1}`;
}

/**
 * One environment's key step (pure): { action: "keep" | "make" | "rotate" |
 * "converge", kid? } or { refuse }. kid: the content source's kid when its
 * kid and public set are both there, else null. copiesAgree: every copy of
 * the public set holds exactly the content source's current key. A rotation
 * that stopped part-way converges on the new pair instead of making another.
 */
export function planTonicKey({ env, hasSeed, kid, copiesAgree, rotate = false }) {
  if (hasSeed !== (kid !== null)) {
    const state = hasSeed ? "a private key but no kid or public set" : "a kid and public set but no private key";
    if (rotate) return { action: "make", kid: nextKid(env, kid) };
    return { refuse: `${env} is half-made (${state}); nothing was changed. If it has never published, remake it with --rotate tonic-publish-key:${env}` };
  }
  if (!hasSeed) return { action: "make", kid: nextKid(env, null) };
  if (!copiesAgree) return { action: "converge" };
  if (rotate) return { action: "rotate", kid: nextKid(env, kid) };
  return { action: "keep" };
}

function newPublishKey(kid) {
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  return { seed: jwk.d, publicJwk: { kty: "OKP", crv: "Ed25519", kid, x: jwk.x } };
}

const setText = (keys) => JSON.stringify({ keys });
function readSet(text) {
  try {
    const keys = JSON.parse(text ?? "")?.keys;
    return Array.isArray(keys) ? keys : null;
  } catch {
    return null;
  }
}
const sameSet = (text, keys) => {
  const have = readSet(text);
  return have !== null && JSON.stringify(have) === JSON.stringify(keys);
};

async function varOf(repo, env, name) {
  if (repo.environmentExists && !(await repo.environmentExists(env))) return undefined;
  return (await repo.variableNames(env)).includes(name) ? await repo.variableGet(env, name) : undefined;
}

/**
 * The Tonic step (D-231, D-232): for staging and production, the publish
 * key pair and KV token in the content source's environments, and the
 * public set in every copy: the content source's own (with the previous key
 * beside a new one, so --rotate-key can check what it re-signs), Polyphony's
 * TF_VAR_tonic_publish_keys (the new key only), and for staging, the
 * content source's production copy. Checks it can write both repos before
 * the first write. Prints key ids only. Returns the number of changes.
 * gh: Polyphony's adapter; source: the content source's (realGh); cf: Cloudflare's.
 */
export async function runTonicPublish({ gh, source, cf, log, inputs, rotate = [], makeKey = newPublishKey }) {
  for (const [who, repo] of [["Polyphony", gh], ["the content source", source]]) {
    if (!(await repo.canAdmin())) throw new Error(`Tonic publish: can't write ${who}'s environments (admin is needed); nothing was changed`);
  }
  const plans = {};
  const problems = [];
  for (const env of TONIC_ENVIRONMENTS) {
    const exists = source.environmentExists ? await source.environmentExists(env) : true;
    const hasSeed = exists && (await source.secretNames(env)).includes(TONIC.seed);
    const hasToken = exists && (await source.secretNames(env)).includes(TONIC.token);
    const kidVar = await varOf(source, env, TONIC.kid);
    const setVar = await varOf(source, env, TONIC.set);
    const kid = kidVar && setVar ? kidVar : null;
    const current = kid ? readSet(setVar)?.find((k) => k.kid === kid) : undefined;
    if (hasSeed && kid && !current) {
      problems.push(`${env}: the content source's ${TONIC.set} doesn't hold ${kid}; nothing was changed; remake it with --rotate tonic-publish-key:${env}`);
      continue;
    }
    let copiesAgree = true;
    if (current) {
      for (const [pe, name] of TONIC_ROOT_ENVIRONMENTS[env]) if (!sameSet(await varOf(gh, pe, name), [current])) copiesAgree = false;
      if (env === "staging" && !sameSet(await varOf(source, "production", TONIC.stagingSet), [current])) copiesAgree = false;
    }
    const want = tonicRotation(rotate, env);
    const p = planTonicKey({ env, hasSeed, kid, copiesAgree, rotate: want.key });
    if (p.refuse) problems.push(p.refuse);
    else plans[env] = { ...p, current, setVar, hasToken, rotateToken: want.token, hasAccount: (await varOf(source, env, TONIC.account)) !== undefined };
  }
  if (problems.length) throw new Error(`Tonic publish: ${problems.join("; ")}`);

  await source.ensureEnvironment("staging", { reviewer: false });
  await source.ensureEnvironment("production", { reviewer: true });
  let changed = 0;
  for (const env of TONIC_ENVIRONMENTS) {
    const p = plans[env];
    let key = p.current;
    if (p.action === "make" || p.action === "rotate") {
      const made = makeKey(p.kid);
      // The seed first: if a later write fails, a re-run sees the copies disagree and converges.
      await source.setSecret(env, TONIC.seed, made.seed);
      changed++;
      key = made.publicJwk;
      const own = p.action === "rotate" && p.current ? [key, p.current] : [key];
      const copies = [
        [source, env, TONIC.kid, key.kid, "content source"],
        [source, env, TONIC.set, setText(own), "content source"],
      ];
      changed += await writeCopies(env, key.kid, copies, [...tfCopies(gh, env, key), ...stagingCopy(source, env, key)]);
      log(`${env}: Tonic publish key ${key.kid} ${p.action === "make" ? "made" : `made, replacing ${p.current?.kid}; now run --rotate-key in the content source's ${env} workflow, then deploy (D-232)`}; the private key went straight to the content source and is never shown`);
    } else if (p.action === "converge") {
      changed += await writeCopies(env, key.kid, [], [...tfCopies(gh, env, key), ...stagingCopy(source, env, key)]);
      log(`${env}: Tonic publish key ${key.kid} kept; its public set's copies brought up to date`);
    } else log(`${env}: Tonic publish key ${key.kid} kept`);
    if (!p.hasAccount) {
      await source.setVariable(env, TONIC.account, inputs.accountId);
      changed++;
    }
    const name = tonicToken(env);
    if (!p.hasToken || p.rotateToken) {
      const spec = tonicTokenSpecs()[name];
      const existing = await cf.findToken(name);
      const value = existing ? await cf.rollToken(existing.id, { expiresInDays: spec.expiresInDays }) : (await cf.createToken({ name, permissions: spec.permissions, expiresInDays: spec.expiresInDays })).value;
      await source.setSecret(env, TONIC.token, value);
      changed++;
      log(`${env}: KV token ${name} ${existing ? "rolled" : "made"} (expires in ${spec.expiresInDays} days) and written to the content source`);
    } else log(`${env}: KV token ${name} kept`);
  }
  return changed;
}

function tfCopies(gh, env, key) {
  return TONIC_ROOT_ENVIRONMENTS[env].map(([pe, name]) => [gh, pe, name, setText([key]), "Polyphony"]);
}

function stagingCopy(source, env, key) {
  return env === "staging" ? [[source, "production", TONIC.stagingSet, setText([key]), "content source"]] : [];
}

/** Writes each copy in order; on a failure, names every copy still stale. */
async function writeCopies(env, kid, first, rest) {
  const all = [...first, ...rest];
  let n = 0;
  for (let i = 0; i < all.length; i++) {
    const [repo, e, name, value] = all[i];
    try {
      await repo.setVariable(e, name, value);
      n++;
    } catch {
      const stale = all.slice(i).map(([, se, sn, , who]) => `${who} ${se} ${sn}`).join(", ");
      throw new Error(`Tonic publish: ${env}: ${kid}'s copies are stale: ${stale}; run the same --rotate again to converge (the new key is kept)`);
    }
  }
  return n;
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

/**
 * gh, cf: adapters (see the fakes in the bootstrap suite; gh.environmentExists(name)
 * says whether an environment exists yet, since the settings create them later); state(): runs
 * INFRA-0002's state bootstrap; show(text): shows a secret once; derive({ pepper,
 * email }) -> { email, subject_id } (makeDeriver); confirm(prompt) -> what
 * Stephen typed; inputs:
 * { accountId, zoneId, endpoint, owner, agent, config: { variables: { env: {..} | repo: {..} }, secrets: { env: {..} } } }.
 */
export async function runBootstrap({ gh, cf, state, show, derive, confirm, randomPepper, source, log = console.log, inputs, rotate = [] }) {
  let changed = 0;
  // The Subject pepper's config rules, before anything changes (INFRA-0006).
  const sc = subjectConfigFindings(inputs.config, rotate);
  if (sc.problems.length) throw new Error(`config: ${sc.problems.join("; ")}`);
  // Tonic's content source and --rotate names (TON-0003), before anything changes.
  const tc = tonicConfigFindings(inputs.config, rotate);
  if (tc.length) throw new Error(`config: ${tc.join("; ")}`);
  for (const n of sc.notes) log(n);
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
    for (const [n, v] of Object.entries(inputs.config?.secrets?.[env] ?? {})) if (n !== OWNER_EMAIL) await put(env, n, v);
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
    for (const [n, v] of Object.entries(vars[env] ?? {})) {
      if (githubName(n) === OWNER_SUBJECT || existing.has(githubName(n)) || v === undefined || v === "") continue;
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

  // Tonic's publish key pairs and KV tokens, into the content source (D-231).
  if (inputs.config?.content_source) changed += await runTonicPublish({ gh, source, cf, log, inputs: { accountId: inputs.accountId }, rotate });
  else log("content source: not in the config; Tonic's publish keys and KV tokens were not made (D-231)");

  // Production's Owner TOTP secret and backup codes: random, shown once (D-170).
  if (!have.production.has("POLYPHONY_OWNER_TOTP_SECRET") || rotate.includes("owner-totp")) {
    const secret = randomTotpSecret();
    const codes = randomBackupCodes();
    await gh.setSecret("production", "POLYPHONY_OWNER_TOTP_SECRET", secret);
    await gh.setSecret("production", "POLYPHONY_OWNER_BACKUP_CODES", JSON.stringify(codes));
    have.production.add("POLYPHONY_OWNER_TOTP_SECRET");
    changed += 2;
    show(`production TOTP secret (enrol it in your authenticator now; it is shown once):\n  ${secret}\nbackup codes (keep them offline; each works once):\n  ${codes.join("\n  ")}`);
    // FU-703: the next production deploy puts it into Fermata (its source fingerprint changes); until then Fermata takes the old one.
    if (rotate.includes("owner-totp")) log("production TOTP: Fermata takes codes from the old secret until the next production deploy is approved, and from the new one only after; keep the old authenticator entry until then (FU-703)");
  }
  log(changed ? `bootstrap: ${changed} change(s) made` : "bootstrap: nothing to do; everything was already in place");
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
      return r.out.trim();
    },
    setVariable: async (env, name, value) => {
      const r = run(["variable", "set", name, "--repo", repo, ...(env ? ["--env", env] : []), "--body", value]);
      if (r.status !== 0) throw new Error(`gh variable set ${name} failed`);
    },
    // TON-0003: whether this login can write the repo's environments, and
    // an environment made main-only, with the owner as its one required
    // reviewer and prevent self-review on when asked (the content source's).
    canAdmin: async () => ghJson(["api", `repos/${repo}`])?.permissions?.admin === true,
    ensureEnvironment: async (env, { reviewer }) => {
      const id = reviewer ? ghJson(["api", `users/${owner}`])?.id : undefined;
      if (reviewer && !Number.isInteger(id)) throw new Error("couldn't read the owner's GitHub id");
      const body = { reviewers: reviewer ? [{ type: "User", id }] : [], prevent_self_review: reviewer, deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
      const put = run(["api", "--method", "PUT", `repos/${repo}/environments/${env}`, "--input", "-"], JSON.stringify(body));
      if (put.status !== 0) throw new Error(`gh api PUT environments/${env} failed`);
      const policies = ghJson(["api", `repos/${repo}/environments/${env}/deployment-branch-policies`])?.branch_policies ?? [];
      if (!policies.some((p) => p.name === "main")) {
        const r = run(["api", "--method", "POST", `repos/${repo}/environments/${env}/deployment-branch-policies`, "--input", "-"], JSON.stringify({ name: "main", type: "branch" }));
        if (r.status !== 0) throw new Error(`gh api POST deployment-branch-policies for ${env} failed`);
      }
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

/** Asks for a value without echoing it (a resume's stored values). */
async function askHidden(prompt) {
  const r = spawnSync("bash", ["-c", 'read -r -s -p "$1: " v </dev/tty; echo >/dev/tty; printf "%s" "$v"', "ask", prompt], { stdio: ["inherit", "pipe", "inherit"], encoding: "utf8" });
  if (r.status !== 0) throw new Error("couldn't read from the terminal");
  return r.stdout;
}

function dryRun() {
  const lines = [
    "check drift.yml is enabled (D-172)",
    `with POLYPHONY_STAGING_HOST known: once, through a one-off token (${emailSetupTokenSpec().permissions.map((p) => p.name).join(", ")}; deleted in the same run), enable Email Routing DNS and the Email Sending subdomain on staging's host, refusing if Email Routing is off on the apex (FU-135); record the host as staging's ${STAGING_MAIL_HOST} (INFRA-0007)`,
    "check the agent account: invite it with write, accept with the agent token, and confirm it is no reviewer and its token can't read secrets, write deployments or administer the repo",
    "apply development/scripts/repo-settings/settings.json (prevent self-review on only once the agent checks pass)",
    ...plannedSteps(),
    ...Object.entries(tokenSpecs()).map(([n, t]) => `ensure API token ${n} (${t.permissions.length} permissions, ${t.expiresInDays} days) as ${t.env}/${t.secret}; an existing one's permissions are brought in line, its value kept`),
    "write each environment's secrets and variables (names in settings.json); keep any already there; remove a retired secret once its replacement is there (TF_VAR_access_alert_emails, OPS-0004)",
    "make staging's and production's Subject pepper once each (32 random bytes; never shown), store the Owner email in its normalised form, and set POLYPHONY_OWNER_SUBJECT_ID from them with cargo's subject-id (D-206, D-207); keep both on a re-run",
    "generate production TOTP secret and backup codes once; show them once",
    "with content_source in the config: make staging's and production's Tonic publish key pair and KV token once each (never shown), write them into the content source's environments, and the public key sets into TF_VAR_tonic_publish_keys (the drift check's prefixed copies too) and the content source; key ids only are printed (D-231)",
    "show staging's read-only state credential and passphrase once (FU-151)",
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
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--rotate") rotate.push(argv[++i]);
    else if (argv[i] === "--config") configFile = argv[++i];
    else if (argv[i] === "--abort") abort = true;
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  const stagingState = stagingStateRun(rotate, abort);
  const e = process.env;
  for (const n of ["BOOTSTRAP_CF_TOKEN", "BOOTSTRAP_ACCOUNT_ID", "BOOTSTRAP_ZONE_ID", "GITHUB_REPOSITORY", "POLYPHONY_REPO_OWNER"]) if (!e[n]) throw new Error(`${n} is not set`);
  const config = configFile ? JSON.parse(readFileSync(configFile, "utf8")) : { variables: {}, secrets: {} };
  const endpoint = `https://${e.BOOTSTRAP_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const cf = realCf({ token: e.BOOTSTRAP_CF_TOKEN, accountId: e.BOOTSTRAP_ACCOUNT_ID, zoneId: e.BOOTSTRAP_ZONE_ID });
  const gh = realGh({ repo: e.GITHUB_REPOSITORY, agent: e.POLYPHONY_AGENT_LOGIN, agentToken: e.BOOTSTRAP_AGENT_TOKEN, owner: e.POLYPHONY_REPO_OWNER });
  // The content source is named only in the local config (D-231).
  const source = config.content_source ? realGh({ repo: config.content_source, owner: e.POLYPHONY_REPO_OWNER }) : null;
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
  if (stagingState) {
    // OPS-0009: the staging state rotation runs alone, not the whole bootstrap.
    const g = { ...gh, ...rotationGh({ repo: e.GITHUB_REPOSITORY }) };
    const ports = { gh: g, cf, s3: r2Client({ endpoint }), probe: realProbe({ endpoint }), endpoint, ask: askHidden, show, log: console.log, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
    const result = stagingState === "abort" ? await abortStagingState(ports) : await rotateStagingState(ports);
    for (const l of result.lines) console.log(l);
    return result.ok ? 0 : 1;
  }
  await runBootstrap({ gh, cf, state, show, derive: makeDeriver(), confirm, source, inputs: { accountId: e.BOOTSTRAP_ACCOUNT_ID, zoneId: e.BOOTSTRAP_ZONE_ID, endpoint, owner: e.POLYPHONY_REPO_OWNER, agent: e.POLYPHONY_AGENT_LOGIN ?? "", config }, rotate });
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
