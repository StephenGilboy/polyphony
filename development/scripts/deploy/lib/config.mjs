#!/usr/bin/env node
// Each deploy job's credentials (INFRA-0004; D-47, D-150, D-170, D-171): the
// GitHub Environment secret names a job holds, and how they map, per root,
// onto the names the infra scripts read (TF_VAR_*, AWS_*, CLOUDFLARE_API_TOKEN).
// A root's command gets only its own root's credential: every other secret
// name of the job is removed from its environment. TF_VAR_host and
// TF_VAR_production_host are never set, and a preset one is dropped (the
// infra scripts read the hosts from POLYPHONY_<ENV>_HOST; PLAT-0006).
// Refusals name variables, never values.
//
// Usage: config.mjs names <job>             the names the job reads, one a line
//        config.mjs secret-names <job>      the secrets among them, and the job's optional ones (to mask)
//        config.mjs masks <job>             ::add-mask:: lines for values derived from them (REP-0007)
//        config.mjs check <job>             exit 1 naming what is missing
//        config.mjs exec <job> <root> [--with-private] -- <command> [args...]
//          --with-private: the command also gets the private settings (D-428); only for cli.mjs
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { DEPLOY_CONFIG_VARS, MCP_SERVER_NAME_VAR, mcpServerNameProblem, cadenceGrantLimitProblem, cadenceHealthPolicyProblem, cadencePageLimitProblem, fermataLifetimesProblem, fermataOAuthLimitProblem, fermataSignInLimitsProblem, readDeployConfig } from "../../../../edge/packages/testkit/src/environments.ts";
import { ownerSubjectProblem, parsePepper } from "./subject.mjs";
import { ADD_KEY, READ_KEY, isOutsideKey, OUTSIDE_KEY_STAND_IN } from "../../backup/lib/outside-key.mjs";
import { RECIPIENTS, RECOVERY_KEY, SIGNING_ROOT, SIGNING_ROOT_STAND_IN, VERIFYING_KEYS, backupVariableProblems, parseRecoveryKeys, recoveryKeyProblem } from "../../backup/lib/recovery-keys.mjs";
import { PRIVATE_CONFIG } from "../../environments/lib/guard.mjs";
import { tonicFrameProblem } from "../../environments/lib/tonic.mjs";
import { FUGUE_CONFIG_PLACEHOLDER, FUGUE_CONFIG_VAR, fugueConfigProblem } from "../../environments/lib/fugue.mjs";
import { OVERTURE_CHAT_PLACEHOLDERS, OVERTURE_CHAT_VAR, OVERTURE_SITE_PLACEHOLDERS, OVERTURE_SITE_VAR, overtureChatProblem, overtureSiteProblem } from "../../environments/lib/overture.mjs";

const RW = (p = "") => ({ key: `${p}TF_STATE_R2_ACCESS_KEY_ID`, secret: `${p}TF_STATE_R2_SECRET_ACCESS_KEY`, pass: `${p}TF_STATE_PASSPHRASE` });
const RO = (p = "") => ({ key: `${p}TF_STATE_R2_READONLY_ACCESS_KEY_ID`, secret: `${p}TF_STATE_R2_READONLY_SECRET_ACCESS_KEY`, pass: `${p}TF_STATE_PASSPHRASE` });
// Staging's Access inputs: who it admits, and who hears of its alerts.
const ACCESS_EMAILS = ["TF_VAR_access_owner_emails", "TF_VAR_alert_emails"];
// The shared root's account-wide alerts (OPS-0004, D-305): their addresses
// and the spend threshold, secrets of every job that plans or applies it.
const ALERTS = ["TF_VAR_alert_emails", "TF_VAR_budget_alert_limit"];
// Names a job may no longer set, and what replaced each (checklist 18).
export const RETIRED = { TF_VAR_access_alert_emails: "TF_VAR_alert_emails" };
const HOSTS = ["POLYPHONY_STAGING_HOST", "POLYPHONY_STAGING_ZONE", "POLYPHONY_PRODUCTION_HOST", "POLYPHONY_PRODUCTION_ZONE"];
// The production root's zone rate limiting rule's limit (FU-635, D-365): a
// secret of every job that plans or applies that root, for it alone (a
// limit is private, like the spend threshold).
const MCP_RATE_LIMIT = "TF_VAR_cadence_mcp_rate_limit";
// The Owner's identity values that are secrets (D-06), not passed to tofu.
const IDENTITY_SECRETS = ["POLYPHONY_OWNER_EMAIL", "POLYPHONY_ACCESS_OWNER_IDENTITY"];
// The environment's Subject pepper (INFRA-0006, D-206): made once by the
// bootstrap, checked against the Owner SubjectId before anything runs, and
// handed to a Worker only through the 0600 bulk secret file.
const SUBJECT_PEPPER = "POLYPHONY_SUBJECT_PEPPER";
// Production's claims seed (FUG-0011, D-388): made by the bootstrap, a secret
// of the production environment only (never production-plan or drift), read
// by the deploy in-process to derive the claims pair, never by a child.
const CLAIMS_SEED = "POLYPHONY_CLAIMS_SEED";
// The dry run's public stand-in for it (dry-run.mjs's SECRET_STAND_INS, D-373), never a real seed.
export const CLAIMS_SEED_STAND_IN = Buffer.alloc(32, 0x3c).toString("base64url");
// The Library config for Repertoire (REP-0007, REP-0010; D-104, D-347,
// D-400): an optional secret of the staging and production jobs, each with
// its own, needed only by a run that deploys a Worker holding a
// repertoire-config row (generated.mjs judges that). It carries the Owner's
// private terms, so it is held back from every child and each term is masked
// on its own before anything prints. Never production-plan's: it runs with no
// approval, and a masked word can drop its outputs (FU-638). Spelled as environments/lib/repertoire.mjs spells it (pinned by test).
const REPERTOIRE_CONFIG = "POLYPHONY_REPERTOIRE_CONFIG";
// Staging's next state passphrase, only for the minutes of a rotation
// (OPS-0009): no root's command gets it, in any job.
const NEXT_PASSPHRASE = "TF_STATE_PASSPHRASE_NEXT";

/**
 * Every other variable a workflow reads or settings.json lists, for any
 * environment or the repository: the ones anyone may read (D-428). Written out, not worked out, so a new
 * variable fails config.test.mjs until someone lists it here or puts it on
 * PRIVATE_CONFIG (environments/lib/guard.mjs), and the workflow policy lets a
 * deploy workflow read no other.
 */
export const PUBLIC_VARS = Object.freeze([
  "POLYPHONY_AGENT_LOGIN",
  "POLYPHONY_BACKUP_RECIPIENTS",
  "POLYPHONY_BACKUP_VERIFYING_KEYS",
  "POLYPHONY_CONTENT_LICENCE",
  "POLYPHONY_LICENCE_HOLDER",
  "POLYPHONY_LICENCE_REQUEST_POINTER",
  "POLYPHONY_MCP_SERVER_NAME",
  "POLYPHONY_OVERTURE_SITE",
  "POLYPHONY_OWNER_DISPLAY_NAME",
  "POLYPHONY_OWNER_SUBJECT_ID",
  "POLYPHONY_PRODUCTION_HOST",
  "POLYPHONY_PRODUCTION_MAIL_HOST",
  "POLYPHONY_PRODUCTION_ZONE",
  "POLYPHONY_SITE_NAME",
  "POLYPHONY_STAGING_HOST",
  "POLYPHONY_STAGING_MAIL_HOST",
  "POLYPHONY_STAGING_ZONE",
  "POLYPHONY_STATE_ROTATE_MODE",
  "POLYPHONY_TONIC_FRAME",
  "POLYPHONY_UPSTREAM_OWNER_NAMES",
  "PRODUCTION_POLYPHONY_BACKUP_VERIFYING_KEYS",
  "STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS",
]);

/**
 * production-plan's copy of production's variables (PLAT-0021, D-373):
 * exactly settings.json's production variables, read from there so a new
 * one can't be forgotten. The bootstrap copies their live values from
 * production; no secret is ever in this list (config.test.mjs).
 */
export const PLAN_MIRRORED_VARS = Object.freeze([...JSON.parse(readFileSync(new URL("../../repo-settings/settings.json", import.meta.url), "utf8")).environments.production.variables]);
// The mirrored names production-plan can't run without: the hosts and every
// deploy config variable that isn't a secret; CONDITIONAL_VARS are checked
// as for production, from the run's placeholders.
// The backups' public halves (OPS-0005, D-397), from the bootstrap: checked by every job that deploys, and before the approval.
const BACKUP_VARS = [RECIPIENTS, VERIFYING_KEYS];
const PLAN_REQUIRED_VARS = [...new Set([...HOSTS, ...BACKUP_VARS, ...DEPLOY_CONFIG_VARS.filter((n) => !IDENTITY_SECRETS.includes(n))])];

/**
 * Secrets no child process of the deploy gets in its environment (INFRA-0006):
 * not wrangler, esbuild or the npm code they load, not the live hook, not an
 * infra command (rootEnv drops every job secret anyway). The process that
 * needs one reads it itself and passes it on only in a 0600 file.
 */
export const HELD_BACK = [SUBJECT_PEPPER, "POLYPHONY_OWNER_TOTP_SECRET", CLAIMS_SEED, REPERTOIRE_CONFIG, SIGNING_ROOT, RECOVERY_KEY, ADD_KEY, READ_KEY];

/** A copy of env without the held-back secrets, for a child process. */
export function childEnv(env) {
  const out = { ...env };
  for (const n of HELD_BACK) delete out[n];
  return out;
}

/**
 * token: the job's Cloudflare API token secret (none for staging-live);
 * roots: each root's state credential and passphrase secret names;
 * ids: whether the job holds the account and zone ids; extra: other secrets;
 * vars: environment variables (and identity secrets) the job needs;
 * deployConfig: the job deploys Workers, so the full D-104 config must read;
 * optional: secrets the job may hold, masked like the rest but not required
 * (a run that needs one says so itself).
 */
export const JOBS = {
  // Staging's Owner TOTP secret, like production's: random, from the
  // bootstrap, shown once, never derived (FER-0012, D-374).
  staging: { token: "CLOUDFLARE_API_TOKEN", roots: { staging: RW() }, ids: true, extra: [...ACCESS_EMAILS, SUBJECT_PEPPER, "POLYPHONY_OWNER_TOTP_SECRET", SIGNING_ROOT, ADD_KEY], vars: [...DEPLOY_CONFIG_VARS, ...BACKUP_VARS], deployConfig: true, optional: [REPERTOIRE_CONFIG, RECOVERY_KEY, READ_KEY, ...PRIVATE_CONFIG] },
  "staging-live": { token: null, roots: { staging: RO() }, ids: false, extra: [], vars: ["POLYPHONY_STAGING_HOST"] },
  "production-plan": { token: "CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION", roots: { production: RO(), shared: RO("SHARED_") }, ids: true, extra: [...ALERTS, MCP_RATE_LIMIT], vars: PLAN_REQUIRED_VARS, optional: PRIVATE_CONFIG },
  // Production's Owner TOTP secret: random, made by the bootstrap and shown
  // once (D-170), kept here for the deploy to put into Fermata (FU-270,
  // D-330). Backup codes are Fermata's alone (D-355). Its Subject pepper,
  // likewise from the bootstrap (D-206). Its claims seed (D-388), from the
  // bootstrap, held only here. Both environments' backup signing root
  // (D-397), likewise. Both jobs hold GitHub's recovery key, which opens a
  // copy when a component gets its old keys back: optional, since a deploy
  // that restores nothing must not wait for it (jobWarnings says when it is
  // no good). Both jobs hold the backup Worker's Backblaze key (D-399), and the
  // one that reads the copies there, for when Cloudflare's bucket has none that
  // can be used: optional, like the recovery key.
  production: { token: "CLOUDFLARE_API_TOKEN", roots: { production: RW(), shared: RW("SHARED_") }, ids: true, extra: ["POLYPHONY_OWNER_TOTP_SECRET", SUBJECT_PEPPER, CLAIMS_SEED, SIGNING_ROOT, ADD_KEY, ...ALERTS, MCP_RATE_LIMIT], vars: [...DEPLOY_CONFIG_VARS, ...BACKUP_VARS], deployConfig: true, optional: [REPERTOIRE_CONFIG, RECOVERY_KEY, READ_KEY, ...PRIVATE_CONFIG] },
  // Staging's state rotation (OPS-0009, D-317): staging's own credentials
  // plus the next passphrase, masked first and never in a root's
  // environment; state-rotate.mjs hands it to tofu alone. The mode
  // (forward or back) is a staging variable the bootstrap sets.
  "state-rotate": { token: "CLOUDFLARE_API_TOKEN", roots: { staging: RW() }, ids: true, extra: [...ACCESS_EMAILS, NEXT_PASSPHRASE], vars: [...HOSTS, "POLYPHONY_STATE_ROTATE_MODE"] },
  drift: {
    token: "CLOUDFLARE_API_TOKEN_READONLY",
    roots: { staging: RO("STAGING_"), production: RO("PRODUCTION_"), shared: RO("SHARED_") },
    ids: true,
    extra: [...new Set([...ACCESS_EMAILS, ...ALERTS]), "GH_SETTINGS_READ_TOKEN", MCP_RATE_LIMIT],
    vars: HOSTS,
  },
};

/**
 * Settings a job needs only when a Worker it deploys or prepares holds the
 * placeholder they fill (FER-0004); those on PRIVATE_CONFIG are secrets, the
 * rest variables: POLYPHONY_FERMATA_LIFETIMES fills
 * {{fermata-lifetimes}}; POLYPHONY_FERMATA_SIGN_IN_LIMITS fills
 * {{fermata-sign-in-limits}} and the Rate Limiting binding's
 * {{fermata-sign-in-network-limit}} (FER-0003 PR 3b), so either asks for it. checkJob is told the run's placeholders (the
 * deploying jobs' scripts read them from the Workers, workers.mjs's
 * placeholdersInRun); a job whose run uses none needs none of these.
 */
export const CONDITIONAL_VARS = Object.freeze({
  POLYPHONY_FERMATA_LIFETIMES: ["{{fermata-lifetimes}}"],
  POLYPHONY_FERMATA_SIGN_IN_LIMITS: ["{{fermata-sign-in-limits}}", "{{fermata-sign-in-network-limit}}"],
  // FU-727 (D-359): Fermata's OAUTH_NETWORK_LIMIT binding.
  POLYPHONY_FERMATA_OAUTH_LIMIT: ["{{fermata-oauth-network-limit}}"],
  // CAD-0004 (D-327): Cadence's GRANT_LIMIT binding.
  POLYPHONY_CADENCE_GRANT_LIMIT: ["{{cadence-grant-limit}}"],
  // FU-852: Cadence's PAGE_LIMIT binding.
  POLYPHONY_CADENCE_PAGE_LIMIT: ["{{cadence-page-limit}}"],
  // CAD-0006 (D-391): Cadence's Health policy, read by the probe run.
  POLYPHONY_CADENCE_HEALTH_POLICY: ["{{cadence-health-policy}}"],
  // TON-0005: Tonic's frame, checked by Tonic's own parseFrame.
  POLYPHONY_TONIC_FRAME: ["{{tonic-frame}}"],
  // CAD-0005 (D-367): Cadence's MCP server name in this environment.
  [MCP_SERVER_NAME_VAR]: ["{{mcp-server-name}}"],
  // FU-480: Overture's site config.
  [OVERTURE_SITE_VAR]: OVERTURE_SITE_PLACEHOLDERS,
  // OVT-0007: Overture's chat (the CHAT var and its two Rate Limiting bindings).
  [OVERTURE_CHAT_VAR]: OVERTURE_CHAT_PLACEHOLDERS,
  // FUG-0011: Fugue's config, composed with variables the job already holds.
  [FUGUE_CONFIG_VAR]: [FUGUE_CONFIG_PLACEHOLDER],
});
const SHAPE = {
  POLYPHONY_FERMATA_LIFETIMES: fermataLifetimesProblem,
  POLYPHONY_FERMATA_SIGN_IN_LIMITS: fermataSignInLimitsProblem,
  POLYPHONY_FERMATA_OAUTH_LIMIT: fermataOAuthLimitProblem,
  POLYPHONY_CADENCE_GRANT_LIMIT: cadenceGrantLimitProblem,
  POLYPHONY_CADENCE_PAGE_LIMIT: cadencePageLimitProblem,
  POLYPHONY_CADENCE_HEALTH_POLICY: cadenceHealthPolicyProblem,
  POLYPHONY_TONIC_FRAME: tonicFrameProblem,
  [MCP_SERVER_NAME_VAR]: mcpServerNameProblem,
  // Only the variable: its second parameter reads the repository's counts, not the environment.
  [OVERTURE_SITE_VAR]: (raw) => overtureSiteProblem(raw),
  [OVERTURE_CHAT_VAR]: overtureChatProblem,
  // Judged with its composed sources, read from the same environment (FUG-0011).
  [FUGUE_CONFIG_VAR]: fugueConfigProblem,
};

/** What is wrong with one conditional setting as env holds it (every gap, joined), or null. Names members and rules, never a value. */
export function settingProblem(name, env) {
  return SHAPE[name]?.(env[name], env) ?? null;
}

/** The environment a deploying job's run deploys or prepares Workers in, or null. */
export function runEnvironment(job) {
  // production-plan's dry run fills production's Workers before the approval (D-373).
  if (job === "production-plan") return "production";
  return job === "staging" || job === "production" ? job : null;
}

/** The secret names a job holds (never passed on to a root's command except as mapped). */
export function secretNames(job) {
  const spec = JOBS[job];
  if (!spec) throw new Error(`unknown job: ${job}`);
  const out = new Set(["AWS_ENDPOINT_URL_S3", ...spec.extra]);
  if (spec.token) out.add(spec.token);
  if (spec.ids) out.add("CLOUDFLARE_ACCOUNT_ID").add("TF_VAR_zone_id");
  for (const r of Object.values(spec.roots)) for (const n of Object.values(r)) out.add(n);
  return [...out];
}

/** The optional secrets a job may hold (masked, held back, never required). */
export function optionalSecretNames(job) {
  if (!JOBS[job]) throw new Error(`unknown job: ${job}`);
  return [...(JOBS[job].optional ?? [])];
}

/**
 * The values derived from a job's secrets that must be masked on their own
 * (REP-0007): each private term of the Library config, since GitHub redacts
 * only the whole value, and each recovery key inside its secret (OPS-0005).
 * loadMasks: repertoire.mjs's repertoireMasks.
 */
export function derivedMasks(job, env, loadMasks) {
  const may = optionalSecretNames(job);
  return [...(may.includes(REPERTOIRE_CONFIG) ? loadMasks(env[REPERTOIRE_CONFIG]) : []), ...(may.includes(RECOVERY_KEY) ? (parseRecoveryKeys(env[RECOVERY_KEY]) ?? []).map((k) => k.identity) : [])];
}

/**
 * ::add-mask:: lines for values: the runner percent-decodes a command's
 * data, so `%`, CR and LF are escaped (%25, %0D, %0A) to mask the value as
 * it is spelled.
 */
export function maskLines(values) {
  return values.map((v) => `::add-mask::${String(v).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
}

/** Every name the job reads: its secrets and its variables. */
export function requiredNames(job) {
  return [...new Set([...secretNames(job), ...JOBS[job].vars])];
}

const set = (env, n) => typeof env[n] === "string" && env[n].trim() !== "";

/** The names the job reads that env lacks. */
export function missingFor(job, env) {
  return requiredNames(job).filter((n) => !set(env, n));
}

/** A refusal for each retired name the environment still sets, naming its replacement. */
export function retiredIn(env) {
  return Object.entries(RETIRED)
    .filter(([old]) => set(env, old))
    .map(([old, now]) => `refusing to run: ${old} is retired; rename that secret to ${now} (OPS-0004, runbook alerts.md)`);
}

/**
 * The environment a root's command runs with, or a refusal naming variables.
 * It holds no private setting (D-428) unless withPrivate, which is for this
 * folder's cli.mjs alone (runsCli).
 */
export function rootEnv(job, root, env, { withPrivate = false } = {}) {
  const spec = JOBS[job];
  if (!spec) return { ok: false, reason: `unknown job: ${job}` };
  const r = spec.roots[root];
  if (!r) return { ok: false, reason: `the ${job} job holds no credential for the ${root} root` };
  const missing = missingFor(job, env);
  if (missing.length) return { ok: false, reason: `refusing to run: ${missing.join(", ")} not set (the ${job} environment's secrets and variables)` };
  const retired = retiredIn(env);
  if (retired.length) return { ok: false, reason: retired[0] };
  const out = { ...env };
  for (const n of [...secretNames(job), ...IDENTITY_SECRETS, ...HELD_BACK, ...(withPrivate ? [] : PRIVATE_CONFIG), "TF_VAR_host", "TF_VAR_production_host", "CLOUDFLARE_API_TOKEN", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "TF_VAR_state_passphrase", "TF_VAR_account_id", NEXT_PASSPHRASE]) delete out[n];
  out.TF_VAR_state_passphrase = env[r.pass];
  out.AWS_ACCESS_KEY_ID = env[r.key];
  out.AWS_SECRET_ACCESS_KEY = env[r.secret];
  out.AWS_ENDPOINT_URL_S3 = env.AWS_ENDPOINT_URL_S3;
  if (spec.token) out.CLOUDFLARE_API_TOKEN = env[spec.token];
  if (spec.ids) {
    out.TF_VAR_account_id = env.CLOUDFLARE_ACCOUNT_ID;
    if (root !== "shared") out.TF_VAR_zone_id = env.TF_VAR_zone_id;
  }
  for (const n of Object.keys(RETIRED)) delete out[n];
  if (root === "staging") for (const n of ACCESS_EMAILS) if (set(env, n)) out[n] = env[n];
  if (root === "shared") for (const n of ALERTS) if (set(env, n)) out[n] = env[n];
  if (root === "production" && set(env, MCP_RATE_LIMIT)) out[MCP_RATE_LIMIT] = env[MCP_RATE_LIMIT];
  return { ok: true, env: out };
}

/** Whether a command is this folder's cli.mjs run by node: the one command that may be given the private settings (D-428). */
export function runsCli(command, args) {
  return command === "node" && args[0] !== undefined && resolve(args[0]) === join(dirname(fileURLToPath(import.meta.url)), "cli.mjs");
}

/**
 * The whole check a job's script runs first: names (and each conditional
 * variable a placeholder in the run needs, with its shape), then the D-104
 * config, then the Owner's SubjectId against the pepper (D-206).
 */
export function checkJob(job, env, { placeholders = new Set() } = {}) {
  if (!JOBS[job]) return [`unknown job: ${job}`];
  const needed = Object.entries(CONDITIONAL_VARS).filter(([, ps]) => ps.some((p) => placeholders.has(p))).map(([n]) => n);
  const missing = [...missingFor(job, env), ...needed.filter((n) => !set(env, n))];
  const retired = retiredIn(env);
  if (missing.length) return [`refusing to run: ${missing.join(", ")} not set (the ${job} environment's secrets and variables)`, ...retired];
  if (retired.length) return retired;
  // GitHub masks a secret line by line, and a line of a few characters would blank other text (D-428).
  const lines = (JOBS[job].optional ?? []).filter((n) => PRIVATE_CONFIG.includes(n) && /[\r\n]/.test(env[n] ?? ""));
  if (lines.length) return lines.map((n) => `refusing to run: ${n} has more than one line; store it with development/scripts/deploy/private-config.sh, which writes one`);
  const bad = needed.map((n) => settingProblem(n, env)).filter((p) => p !== null);
  // D-388: a malformed seed refuses like a missing one, before anything runs, naming the variable only.
  if (JOBS[job].extra.includes(CLAIMS_SEED) && parsePepper(env[CLAIMS_SEED]) === null) bad.push(`${CLAIMS_SEED} isn't 32 bytes of unpadded base64url; run the bootstrap (D-388)`);
  // The stand-in is in the repo, so anyone could derive its pair: never a real seed.
  else if (JOBS[job].extra.includes(CLAIMS_SEED) && env[CLAIMS_SEED] === CLAIMS_SEED_STAND_IN) bad.push(`${CLAIMS_SEED} is the dry run's public stand-in, not the bootstrap's seed; run the bootstrap with --rotate claims (D-388)`);
  if (JOBS[job].vars.includes(VERIFYING_KEYS)) {
    const holdsRoot = JOBS[job].extra.includes(SIGNING_ROOT);
    bad.push(...backupVariableProblems({ env: job === "staging" ? "staging" : "production", recipients: env[RECIPIENTS], verifyingKeys: env[VERIFYING_KEYS], root: holdsRoot ? env[SIGNING_ROOT] : undefined }));
    if (holdsRoot && env[SIGNING_ROOT] === SIGNING_ROOT_STAND_IN) bad.push(`${SIGNING_ROOT} is the dry run's public stand-in, not the bootstrap's (D-397)`);
  }
  if (JOBS[job].extra.includes(ADD_KEY)) {
    if (!isOutsideKey(env[ADD_KEY])) bad.push(`${ADD_KEY} isn't a Backblaze application key as <key id>:<key>; run development/scripts/backup/outside-store.sh (D-399)`);
    else if (env[ADD_KEY] === OUTSIDE_KEY_STAND_IN) bad.push(`${ADD_KEY} is the dry run's public stand-in, not a key (D-399)`);
  }
  if (bad.length) return bad.map((p) => `refusing to run: ${p}`);
  if (JOBS[job].deployConfig) {
    const c = readDeployConfig(env);
    if (!c.ok) return [`refusing to run: the deploy config (D-104) doesn't read: ${c.reason}`];
    const p = ownerSubjectProblem({ pepper: env[SUBJECT_PEPPER], email: env.POLYPHONY_OWNER_EMAIL, subjectId: env.POLYPHONY_OWNER_SUBJECT_ID });
    if (p) return [`refusing to run: ${p}`];
  }
  return [];
}

/** What a job should say and go on: a recovery key that opens nothing, or no key to Backblaze, is found now, not on the day of a loss (OPS-0005). */
export function jobWarnings(job, env) {
  if (!optionalSecretNames(job).includes(RECOVERY_KEY)) return [];
  const p = recoveryKeyProblem(env[RECOVERY_KEY], env[RECIPIENTS]);
  const outside = isOutsideKey(env[READ_KEY]) ? null : `${READ_KEY} is not set, or isn't a Backblaze application key as <key id>:<key>; run development/scripts/backup/outside-store.sh (D-399)`;
  return [
    ...(p === null ? [] : [`${p}. This deploy goes on, but one that has to restore something would stop.`]),
    ...(outside === null ? [] : [`${outside}. This deploy goes on, but one that needs a copy from Backblaze would stop.`]),
  ];
}

async function main(argv) {
  const [cmd, job, ...rest] = argv;
  try {
    if (cmd === "names") {
      for (const n of requiredNames(job)) console.log(n);
      return 0;
    }
    if (cmd === "secret-names") {
      for (const n of [...secretNames(job), ...optionalSecretNames(job)]) console.log(n);
      for (const n of IDENTITY_SECRETS) if (JOBS[job].vars.includes(n)) console.log(n);
      return 0;
    }
    if (cmd === "masks") {
      // Loaded only for a job that may hold the Library config: it loads Repertoire's WASM.
      if (!optionalSecretNames(job).includes(REPERTOIRE_CONFIG)) return 0;
      const { repertoireMasks } = await import("../../environments/lib/repertoire.mjs");
      for (const line of maskLines(derivedMasks(job, process.env, repertoireMasks))) console.log(line);
      return 0;
    }
    if (cmd === "check") {
      // Loaded here, not at the top: the self-hosting check copies this file alone.
      const runEnv = runEnvironment(job);
      const placeholders = runEnv === null ? new Set() : (await import("./workers.mjs")).placeholdersInRun(resolve(fileURLToPath(import.meta.url), "../../../../.."), runEnv);
      const p = checkJob(job, process.env, { placeholders });
      for (const x of p) console.error(`deploy: ${x}`);
      for (const w of p.length ? [] : jobWarnings(job, process.env)) {
        console.error(`deploy: warning: ${w}`);
        if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `**Warning:** ${w}\n\n`);
      }
      return p.length ? 1 : 0;
    }
    if (cmd === "exec") {
      const withPrivate = rest[1] === "--with-private";
      const [root, dashes, command, ...args] = withPrivate ? rest.toSpliced(1, 1) : rest;
      if (dashes !== "--" || !command) return usage();
      if (withPrivate && !runsCli(command, args)) {
        console.error("deploy: refusing to run: --with-private is only for node and deploy/lib/cli.mjs (D-428)");
        return 1;
      }
      const r = rootEnv(job, root, process.env, { withPrivate });
      if (!r.ok) {
        console.error(`deploy: ${r.reason}`);
        return 1;
      }
      const res = spawnSync(command, args, { env: r.env, stdio: "inherit" });
      if (res.error) {
        console.error(`deploy: could not run ${command}: ${res.error.code ?? res.error.message}`);
        return 1;
      }
      return res.status ?? 1;
    }
  } catch (e) {
    console.error(`deploy: ${e.message}`);
    return 1;
  }
  return usage();
}

function usage() {
  console.error("usage: config.mjs names|secret-names|masks|check <job> | exec <job> <root> [--with-private] -- <command> [args...]");
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exit(await main(process.argv.slice(2)));
