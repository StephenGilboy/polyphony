// INFRA-0004: each deploy job maps its GitHub Environment secrets to the
// names the infra scripts read, per root, and refuses a missing one by name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLAIMS_SEED_STAND_IN, CONDITIONAL_VARS, HELD_BACK, JOBS, PLAN_MIRRORED_VARS, PUBLIC_VARS, checkJob, childEnv, derivedMasks, jobWarnings, maskLines, missingFor, optionalSecretNames, requiredNames, rootEnv, runEnvironment, secretNames } from "../../../deploy/lib/config.mjs";
import { PRIVATE_CONFIG } from "../../../environments/lib/guard.mjs";
import { OVERTURE_SITE_PLACEHOLDERS } from "../../../environments/lib/overture.mjs";
import { ADD_KEY, OUTSIDE_KEY_STAND_IN, READ_KEY } from "../../../backup/lib/outside-key.mjs";
import { stored } from "./losses-world.mjs";
import { SIGNING_ROOT_STAND_IN, newIdentity, publicHalves, recipientEntry, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";

const SENTINEL = "sentinel-config-91c2";
function full(job) {
  const env = {};
  for (const n of missingFor(job, {})) env[n] = `${SENTINEL}-${n}`;
  return env;
}

test("security: given a value holding a percent sign, CR or LF, its mask line is escaped as the runner decodes it, percent first (REP-0007)", () => {
  assert.deepEqual(maskLines(["plain", "a%b", "a\rb", "a\nb", "%0D"]), ["::add-mask::plain", "::add-mask::a%25b", "::add-mask::a%0Db", "::add-mask::a%0Ab", "::add-mask::%250D"]);
});

test("security: given the staging-live job, it needs only staging's read-only state credential, passphrase and endpoint, and no API token", () => {
  const names = missingFor("staging-live", {});
  assert.deepEqual(names.sort(), ["AWS_ENDPOINT_URL_S3", "POLYPHONY_STAGING_HOST", "TF_STATE_PASSPHRASE", "TF_STATE_R2_READONLY_ACCESS_KEY_ID", "TF_STATE_R2_READONLY_SECRET_ACCESS_KEY"].sort());
  const r = rootEnv("staging-live", "staging", full("staging-live"));
  assert.equal(r.ok, true);
  assert.equal(r.env.CLOUDFLARE_API_TOKEN, undefined);
  assert.equal(r.env.AWS_ACCESS_KEY_ID, `${SENTINEL}-TF_STATE_R2_READONLY_ACCESS_KEY_ID`);
});

test("security: given the production-plan job, every credential it maps is a read-only one", () => {
  const names = missingFor("production-plan", {});
  for (const n of names) {
    if (/ACCESS_KEY_ID|SECRET_ACCESS_KEY/.test(n)) assert.match(n, /READONLY/, `${n} must be read-only`);
    if (/API_TOKEN/.test(n)) assert.match(n, /READONLY/, `${n} must be read-only`);
  }
  assert.ok(names.includes("CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION"));
  assert.ok(!names.includes("CLOUDFLARE_API_TOKEN"));
});

test("security: given production's variables in settings.json, production-plan mirrors exactly them, and no secret of any environment (D-373)", () => {
  const settings = JSON.parse(readFileSync(new URL("../../../repo-settings/settings.json", import.meta.url), "utf8"));
  assert.deepEqual([...PLAN_MIRRORED_VARS].sort(), [...settings.environments.production.variables].sort());
  assert.deepEqual([...settings.environments["production-plan"].variables].sort(), [...PLAN_MIRRORED_VARS].sort(), "settings.json gives production-plan the same names");
  for (const n of Object.keys(CONDITIONAL_VARS)) assert.equal(PLAN_MIRRORED_VARS.includes(n), !PRIVATE_CONFIG.includes(n), `${n} is mirrored unless it is private`);
  for (const env of Object.values(settings.environments)) for (const s of env.secrets ?? []) assert.ok(!PLAN_MIRRORED_VARS.includes(s), `${s} is a secret`);
  for (const n of ["POLYPHONY_OWNER_EMAIL", "POLYPHONY_ACCESS_OWNER_IDENTITY", ...HELD_BACK]) {
    assert.ok(!PLAN_MIRRORED_VARS.includes(n), `${n} isn't mirrored`);
    assert.ok(!missingFor("production-plan", {}).includes(n), `production-plan doesn't read ${n}`);
  }
});

test("security: given settings.json, production-plan's environment holds exactly the read-only credentials and private settings its job spec lists (D-373, D-428)", () => {
  const settings = JSON.parse(readFileSync(new URL("../../../repo-settings/settings.json", import.meta.url), "utf8"));
  assert.deepEqual([...settings.environments["production-plan"].secrets].sort(), [...secretNames("production-plan"), ...PRIVATE_CONFIG].sort());
});

test("security: given the production-plan job, its token and every state root are read-only (D-373: no write credential before the approval)", () => {
  assert.match(JOBS["production-plan"].token, /READONLY/);
  for (const r of Object.values(JOBS["production-plan"].roots)) for (const k of [r.key, r.secret]) assert.match(k, /READONLY/, k);
});

test("given production-plan without a conditional variable a production Worker's placeholder needs, it refuses at its start, as production does", () => {
  assert.equal(runEnvironment("production-plan"), "production");
  const env = Object.fromEntries(missingFor("production-plan", {}).map((n) => [n, "x"]));
  const [placeholder] = CONDITIONAL_VARS.POLYPHONY_MCP_SERVER_NAME;
  const p = checkJob("production-plan", env, { placeholders: new Set([placeholder]) });
  assert.match(p.join("\n"), /POLYPHONY_MCP_SERVER_NAME not set/);
});

test("security: given a root's environment, it holds only that root's state credential, never another root's", () => {
  const env = full("production");
  const p = rootEnv("production", "production", env);
  const s = rootEnv("production", "shared", env);
  assert.equal(p.env.AWS_ACCESS_KEY_ID, `${SENTINEL}-TF_STATE_R2_ACCESS_KEY_ID`);
  assert.equal(s.env.AWS_ACCESS_KEY_ID, `${SENTINEL}-SHARED_TF_STATE_R2_ACCESS_KEY_ID`);
  assert.equal(s.env.TF_VAR_state_passphrase, `${SENTINEL}-SHARED_TF_STATE_PASSPHRASE`);
  for (const k of Object.keys(p.env)) assert.ok(!k.startsWith("SHARED_"), `production's env carries ${k}`);
  for (const k of Object.keys(s.env)) assert.ok(!/^TF_STATE_/.test(k), `shared's env carries ${k}`);
  assert.equal(s.env.TF_VAR_zone_id, undefined, "shared takes no zone id");
});

test("given any job, the map never sets TF_VAR_host or TF_VAR_production_host, and drops a preset one (PLAT-0006)", () => {
  for (const job of Object.keys(JOBS)) {
    const env = { ...full(job), TF_VAR_host: "x.example.com", TF_VAR_production_host: "y.example.com" };
    for (const root of Object.keys(JOBS[job].roots)) {
      const r = rootEnv(job, root, env);
      assert.equal(r.ok, true, `${job}/${root}`);
      assert.equal(r.env.TF_VAR_host, undefined);
      assert.equal(r.env.TF_VAR_production_host, undefined);
    }
  }
});

test("given a missing secret, the refusal names the variable and never a value", () => {
  const env = full("staging");
  delete env.TF_STATE_PASSPHRASE;
  const r = rootEnv("staging", "staging", env);
  assert.equal(r.ok, false);
  assert.match(r.reason, /TF_STATE_PASSPHRASE/);
  assert.ok(!r.reason.includes(SENTINEL));
});

test("given the drift job, it maps each root's own read-only credential and the settings token", () => {
  const names = missingFor("drift", {});
  for (const n of ["STAGING_TF_STATE_R2_READONLY_ACCESS_KEY_ID", "PRODUCTION_TF_STATE_PASSPHRASE", "SHARED_TF_STATE_R2_READONLY_SECRET_ACCESS_KEY", "CLOUDFLARE_API_TOKEN_READONLY", "GH_SETTINGS_READ_TOKEN", "POLYPHONY_STAGING_HOST", "POLYPHONY_PRODUCTION_HOST"]) assert.ok(names.includes(n), n);
  const r = rootEnv("drift", "staging", full("drift"));
  assert.equal(r.env.CLOUDFLARE_API_TOKEN, `${SENTINEL}-CLOUDFLARE_API_TOKEN_READONLY`);
  assert.equal(r.env.TF_VAR_access_owner_emails, `${SENTINEL}-TF_VAR_access_owner_emails`);
});

// OPS-0004 (D-305): the account-wide alerts' addresses and spend threshold
// reach only the shared root, in every job that plans or applies it.
test("given the production, production-plan and drift jobs, the shared root gets the alert addresses and the spend threshold, and no other root gets the threshold", () => {
  for (const job of ["production", "production-plan", "drift"]) {
    const names = missingFor(job, {});
    assert.ok(names.includes("TF_VAR_alert_emails") && names.includes("TF_VAR_budget_alert_limit"), job);
    const shared = rootEnv(job, "shared", full(job));
    assert.equal(shared.env.TF_VAR_alert_emails, `${SENTINEL}-TF_VAR_alert_emails`, job);
    assert.equal(shared.env.TF_VAR_budget_alert_limit, `${SENTINEL}-TF_VAR_budget_alert_limit`, job);
    for (const root of Object.keys(JOBS[job].roots).filter((r) => r !== "shared")) {
      assert.equal(rootEnv(job, root, full(job)).env.TF_VAR_budget_alert_limit, undefined, `${job}/${root}`);
    }
  }
  assert.equal(rootEnv("staging", "staging", full("staging")).env.TF_VAR_alert_emails, `${SENTINEL}-TF_VAR_alert_emails`);
  assert.ok(!missingFor("staging", {}).includes("TF_VAR_budget_alert_limit"));
});

// FU-635 (D-365): the zone rate limiting rule's limit is a variable of every
// job that plans or applies the production root, and reaches that root only.
test("given the production, production-plan and drift jobs, only the production root gets the MCP rate limit", () => {
  for (const job of ["production", "production-plan", "drift"]) {
    assert.ok(missingFor(job, {}).includes("TF_VAR_cadence_mcp_rate_limit"), job);
    assert.ok(secretNames(job).includes("TF_VAR_cadence_mcp_rate_limit"), `${job}: masked like the spend threshold`);
    assert.equal(rootEnv(job, "production", full(job)).env.TF_VAR_cadence_mcp_rate_limit, full(job).TF_VAR_cadence_mcp_rate_limit, job);
    for (const root of Object.keys(JOBS[job].roots).filter((r) => r !== "production")) {
      assert.equal(rootEnv(job, root, full(job)).env.TF_VAR_cadence_mcp_rate_limit, undefined, `${job}/${root}`);
    }
  }
  for (const job of ["staging", "staging-live", "state-rotate"]) assert.ok(!missingFor(job, {}).includes("TF_VAR_cadence_mcp_rate_limit"), job);
});

test("given a job that still sets the retired TF_VAR_access_alert_emails, it refuses by name, naming the replacement and never a value", () => {
  for (const job of ["staging", "drift"]) {
    const env = { ...full(job), TF_VAR_access_alert_emails: `${SENTINEL}-old` };
    const r = rootEnv(job, "staging", env);
    assert.equal(r.ok, false, job);
    assert.match(r.reason, /TF_VAR_access_alert_emails is retired; rename that secret to TF_VAR_alert_emails/);
    assert.ok(!r.reason.includes(SENTINEL));
    assert.ok(checkJob(job, env).some((m) => /TF_VAR_access_alert_emails is retired/.test(m)), job);
  }
});

test("given an unknown job or a root the job doesn't hold, the map refuses", () => {
  assert.equal(rootEnv("nope", "staging", {}).ok, false);
  assert.equal(rootEnv("staging", "production", full("staging")).ok, false);
});

// INFRA-0006 (D-206): the Subject pepper is a secret of the staging and
// production jobs only, masked, required, checked, and never passed on.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const V = JSON.parse(readFileSync(join(ROOT, "crates/subject-id/vectors/subject-id.json"), "utf8")).accepted[0];
// Usable, non-secret fixture values for D-104's config (as deploy.test.sh's).
const FIXTURE = {
  POLYPHONY_STAGING_HOST: "staging.example.net", POLYPHONY_STAGING_ZONE: "example.net", POLYPHONY_PRODUCTION_HOST: "example.net", POLYPHONY_PRODUCTION_ZONE: "example.net",
  POLYPHONY_OWNER_DISPLAY_NAME: "Fixture Owner", POLYPHONY_SITE_NAME: "Fixture Site", POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@example.net",
  POLYPHONY_LICENCE_HOLDER: "Fixture Owner", POLYPHONY_CONTENT_LICENCE: "Fixture licence", POLYPHONY_LICENCE_REQUEST_POINTER: "Fixture pointer",
};
// Production's claims seed (D-388), well-formed, made here so no file holds one.
const SEED = Buffer.alloc(32, 0x11).toString("base64url");
// The backup keys (OPS-0005, D-397), made here too.
const OWNER_KEYS = { staging: newIdentity(), production: newIdentity() };
// The Backblaze key (D-399), made up.
const OUTSIDE_KEY = `${"0a".repeat(12)}1:${SENTINEL}-outside`;
const backup = (env) => {
  const root = signingRootOf(env, OWNER_KEYS[env]);
  return { POLYPHONY_BACKUP_SIGNING_ROOT: root, POLYPHONY_BACKUP_RECIPIENTS: JSON.stringify([recipientEntry("owner", OWNER_KEYS[env]), recipientEntry("github", newIdentity())]), POLYPHONY_BACKUP_VERIFYING_KEYS: JSON.stringify({ current: publicHalves(env, root), accepted: [] }), POLYPHONY_BACKUP_OUTSIDE_KEY: OUTSIDE_KEY };
};
const agreeing = (job) => ({ ...full(job), ...FIXTURE, ...backup(job === "staging" ? "staging" : "production"), POLYPHONY_SUBJECT_PEPPER: V.pepper, POLYPHONY_OWNER_EMAIL: V.normalised, POLYPHONY_OWNER_SUBJECT_ID: V.subject_id, ...(job === "production" ? { POLYPHONY_CLAIMS_SEED: SEED } : {}) });

test("security: given each job, only staging and production hold the Subject pepper, as a secret (so it is masked first) that the job requires", () => {
  for (const job of Object.keys(JOBS)) {
    const holds = ["staging", "production"].includes(job);
    assert.equal(secretNames(job).includes("POLYPHONY_SUBJECT_PEPPER"), holds, job);
    assert.equal(missingFor(job, {}).includes("POLYPHONY_SUBJECT_PEPPER"), holds, job);
  }
});

test("security: given settings.json, the Subject pepper is an environment secret of staging and production only", () => {
  const settings = JSON.parse(readFileSync(join(ROOT, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const [env, e] of Object.entries(settings.environments)) assert.equal(e.secrets.includes("POLYPHONY_SUBJECT_PEPPER"), ["staging", "production"].includes(env), env);
  assert.ok(!(settings.secrets ?? []).includes("POLYPHONY_SUBJECT_PEPPER"), "never a repository secret, which a branch workflow could read");
});

test("security: given a root's command, the Subject pepper and the Owner TOTP secret are never in its environment", () => {
  for (const job of ["staging", "production"]) {
    const env = { ...agreeing(job), POLYPHONY_OWNER_TOTP_SECRET: `${SENTINEL}-totp` };
    for (const root of Object.keys(JOBS[job].roots)) {
      const r = rootEnv(job, root, env);
      assert.equal(r.ok, true, `${job}/${root}`);
      for (const n of HELD_BACK) assert.equal(r.env[n], undefined, `${job}/${root}: ${n}`);
      assert.ok(!Object.values(r.env).includes(V.pepper), `${job}/${root}: the pepper under another name`);
    }
  }
});

test("security: given a job's environment, childEnv drops exactly the Subject pepper, the Owner TOTP secret, production's claims seed, staging's Library config (REP-0007) and the backup keys (D-397, D-399)", () => {
  assert.deepEqual([...HELD_BACK].sort(), ["POLYPHONY_BACKUP_OUTSIDE_KEY", "POLYPHONY_BACKUP_OUTSIDE_READ_KEY", "POLYPHONY_BACKUP_SIGNING_ROOT", "POLYPHONY_CLAIMS_SEED", "POLYPHONY_OWNER_TOTP_SECRET", "POLYPHONY_RECOVERY_KEY", "POLYPHONY_REPERTOIRE_CONFIG", "POLYPHONY_SUBJECT_PEPPER"]);
  const env = { ...agreeing("production"), POLYPHONY_OWNER_TOTP_SECRET: "t" };
  const out = childEnv(env);
  for (const n of HELD_BACK) assert.equal(out[n], undefined, n);
  const kept = Object.keys(env).filter((n) => !HELD_BACK.includes(n));
  assert.deepEqual(Object.keys(out).sort(), kept.sort());
  assert.equal(env.POLYPHONY_SUBJECT_PEPPER, V.pepper, "the job's own environment is untouched");
});

// FER-0008 PR 5 (D-355): Fermata makes every backup set, so no deploy job holds codes.
test("security: no deploy job, the deploy check or the deploy workflow names the retired POLYPHONY_OWNER_BACKUP_CODES", () => {
  const retired = ["POLYPHONY", "OWNER", "BACKUP", "CODES"].join("_");
  for (const [job, j] of Object.entries(JOBS)) assert.ok(![...j.extra, ...j.vars].includes(retired), job);
  assert.ok(!HELD_BACK.includes(retired));
  for (const f of ["development/scripts/deploy/lib/config.mjs", ".github/workflows/deploy.yml"]) assert.ok(!readFileSync(join(ROOT, f), "utf8").includes(retired), `${f} still names it`);
});

test("given a staging or production job whose pepper, Owner email and Owner SubjectId agree, the check lets the deploy go ahead", () => {
  for (const job of ["staging", "production"]) assert.deepEqual(checkJob(job, agreeing(job)), [], job);
});

test("security: given a staging or production job whose pepper, Owner email or Owner SubjectId was changed, the check refuses naming the variables only", () => {
  for (const job of ["staging", "production"]) {
    for (const [k, v] of [["POLYPHONY_SUBJECT_PEPPER", "x".repeat(43)], ["POLYPHONY_OWNER_EMAIL", "someone@example.test"], ["POLYPHONY_OWNER_SUBJECT_ID", "y".repeat(43)], ["POLYPHONY_SUBJECT_PEPPER", `${V.pepper}=`], ["POLYPHONY_OWNER_EMAIL", ` ${V.normalised}`]]) {
      const p = checkJob(job, { ...agreeing(job), [k]: v });
      assert.equal(p.length, 1, `${job} ${k}`);
      assert.match(p[0], new RegExp(`refusing to run: .*${k}`), `${job} ${k}`);
      for (const value of [V.pepper, V.normalised, V.subject_id, v.trim()]) assert.ok(!p[0].includes(value), `${job} ${k}: quotes a value`);
    }
  }
});

// OPS-0009 (D-317): the staging state rotation job holds staging's own
// credentials plus the next passphrase, which is masked and never reaches a
// root's command; only state-rotate.mjs hands it to tofu.
test("security: given the state-rotate job, the next passphrase is a secret it requires (so it is masked first) and no root's command gets it", () => {
  assert.ok(secretNames("state-rotate").includes("TF_STATE_PASSPHRASE_NEXT"));
  assert.ok(missingFor("state-rotate", {}).includes("TF_STATE_PASSPHRASE_NEXT"));
  assert.ok(missingFor("state-rotate", {}).includes("POLYPHONY_STATE_ROTATE_MODE"));
  assert.ok(!secretNames("state-rotate").includes("POLYPHONY_STATE_ROTATE_MODE"), "the mode is a variable, not a secret");
  assert.deepEqual(Object.keys(JOBS["state-rotate"].roots), ["staging"]);
  assert.equal(JOBS["state-rotate"].deployConfig, undefined, "it deploys nothing");
  for (const job of Object.keys(JOBS)) {
    if (job !== "state-rotate") assert.ok(!secretNames(job).includes("TF_STATE_PASSPHRASE_NEXT"), `${job} holds no next passphrase`);
    const env = { ...full(job), TF_STATE_PASSPHRASE_NEXT: `${SENTINEL}-next` };
    for (const root of Object.keys(JOBS[job].roots)) {
      const r = rootEnv(job, root, env);
      assert.equal(r.ok, true, `${job}/${root}`);
      assert.equal(r.env.TF_STATE_PASSPHRASE_NEXT, undefined, `${job}/${root}`);
      assert.ok(!Object.values(r.env).includes(`${SENTINEL}-next`), `${job}/${root}: the next passphrase under another name`);
    }
  }
  const r = rootEnv("state-rotate", "staging", full("state-rotate"));
  assert.equal(r.env.TF_VAR_state_passphrase, `${SENTINEL}-TF_STATE_PASSPHRASE`, "tofu's own variable is the current passphrase");
  assert.equal(r.env.AWS_ACCESS_KEY_ID, `${SENTINEL}-TF_STATE_R2_ACCESS_KEY_ID`, "the read-write state credential");
});

// CAD-0005 PR 2 (FU-135): the launch run's release lists (Echo and mail capture staging-only, Fugue held)
// deploy Fermata, Tonic, Overture and Cadence to production; its job refuses at the start, naming each,
// while any of their deploy config is missing. The committed production fills are placeholders, never a limit of one.
test("security: given production's launch release lists, the production job refuses at the start while the server name or any limit variable is missing, naming each", async () => {
  const { componentsFor, listComponents, placeholdersOf } = await import("../../../deploy/lib/workers.mjs");
  const { CONDITIONAL_VARS } = await import("../../../deploy/lib/config.mjs");
  const run = componentsFor("production", listComponents(join(ROOT, "edge/workers")), { workers: ["motif-echo", "mail-capture"] }, { workers: ["motif-fugue"] });
  const placeholders = placeholdersOf(ROOT, "production", run);
  const needed = Object.entries(CONDITIONAL_VARS).filter(([, ps]) => ps.some((p) => placeholders.has(p))).map(([n]) => n);
  for (const n of ["POLYPHONY_MCP_SERVER_NAME", "POLYPHONY_FERMATA_LIFETIMES", "POLYPHONY_FERMATA_SIGN_IN_LIMITS", "POLYPHONY_FERMATA_OAUTH_LIMIT", "POLYPHONY_CADENCE_GRANT_LIMIT", "POLYPHONY_CADENCE_PAGE_LIMIT", "POLYPHONY_CADENCE_HEALTH_POLICY"]) {
    assert.ok(needed.includes(n), `${n} is not asked for by the launch run`);
    const env = agreeing("production");
    for (const m of needed) delete env[m];
    const p = checkJob("production", env, { placeholders });
    assert.match(p[0], new RegExp(`^refusing to run: .*\\b${n}\\b.* not set`), n);
  }
});

// FUG-0011 PR 1 (D-388): production's claims seed reaches the production job alone, and no child of it.
test("security: given each job, only production holds the claims seed, as a secret it requires (masked first); production-plan, drift and staging never do", () => {
  for (const job of Object.keys(JOBS)) {
    const holds = job === "production";
    assert.equal(secretNames(job).includes("POLYPHONY_CLAIMS_SEED"), holds, job);
    assert.equal(missingFor(job, {}).includes("POLYPHONY_CLAIMS_SEED"), holds, job);
  }
  assert.ok(!PLAN_MIRRORED_VARS.includes("POLYPHONY_CLAIMS_SEED"));
});

test("security: given settings.json, the claims seed is a secret of the production environment only, never a variable or a repository secret", () => {
  const settings = JSON.parse(readFileSync(join(ROOT, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const [env, e] of Object.entries(settings.environments)) {
    assert.equal(e.secrets.includes("POLYPHONY_CLAIMS_SEED"), env === "production", env);
    assert.ok(!(e.variables ?? []).includes("POLYPHONY_CLAIMS_SEED"), env);
  }
  assert.ok(!(settings.secrets ?? []).includes("POLYPHONY_CLAIMS_SEED"));
});

test("security: given the deploy workflow, only the production job's step reads the claims seed", () => {
  const wf = readFileSync(join(ROOT, ".github/workflows/deploy.yml"), "utf8");
  const uses = wf.split("\n").filter((l) => l.includes("secrets.POLYPHONY_CLAIMS_SEED"));
  assert.equal(uses.length, 1, "named once");
  const jobs = wf.split(/\n(?=  [a-z][a-z-]*:\n)/);
  const holders = jobs.filter((j) => j.includes("secrets.POLYPHONY_CLAIMS_SEED")).map((j) => j.match(/^\s*([a-z][a-z-]*):/)[1]);
  assert.deepEqual(holders, ["production"]);
});

test("security: given the production job, the claims seed is in no root's environment and no child's (childEnv), under its name or as a value", () => {
  const env = agreeing("production");
  for (const root of Object.keys(JOBS.production.roots)) {
    const r = rootEnv("production", root, env);
    assert.equal(r.ok, true, root);
    assert.equal(r.env.POLYPHONY_CLAIMS_SEED, undefined, root);
    assert.ok(!Object.values(r.env).includes(SEED), `${root}: the seed under another name`);
  }
  const child = childEnv(env);
  assert.equal(child.POLYPHONY_CLAIMS_SEED, undefined);
  assert.ok(!Object.values(child).includes(SEED));
});

test("security: given the production job without its claims seed, or a malformed one, the check refuses before anything runs, naming the variable only", () => {
  const { POLYPHONY_CLAIMS_SEED: _, ...without } = agreeing("production");
  assert.match(checkJob("production", without).join("\n"), /POLYPHONY_CLAIMS_SEED not set/);
  for (const bad of ["not-a-seed!", `${SEED}=`, Buffer.alloc(31, 1).toString("base64url"), Buffer.alloc(32, 0x11).toString("base64")]) {
    const p = checkJob("production", { ...agreeing("production"), POLYPHONY_CLAIMS_SEED: bad });
    assert.match(p.join("\n"), /refusing to run: POLYPHONY_CLAIMS_SEED isn't 32 bytes of unpadded base64url/, bad);
    assert.ok(!p.join("\n").includes(bad), "never the value");
  }
  assert.deepEqual(checkJob("production", agreeing("production")), []);
  assert.deepEqual(checkJob("staging", agreeing("staging")), [], "staging needs no seed");
});

test("security: given the production job with the dry run's public stand-in as its claims seed, the check refuses, naming the variable only (review note 1)", async () => {
  const { SECRET_STAND_INS } = await import("../../../deploy/lib/dry-run.mjs");
  assert.equal(SECRET_STAND_INS.POLYPHONY_CLAIMS_SEED, CLAIMS_SEED_STAND_IN, "one stand-in, shared");
  const p = checkJob("production", { ...agreeing("production"), POLYPHONY_CLAIMS_SEED: CLAIMS_SEED_STAND_IN });
  assert.match(p.join("\n"), /refusing to run: POLYPHONY_CLAIMS_SEED is the dry run's public stand-in/);
  assert.ok(!p.join("\n").includes(CLAIMS_SEED_STAND_IN));
});

test("given production's Overture site with a counted showcase fact, the start check reads the repository's counts rather than the environment (production-plan threw 'counts is not a function')", () => {
  const site = JSON.stringify({ description: "A fixture site.", examples: ["What does Robin build?"], jurisdiction: "Fixture County", contact: "https://contact.example.net/robin", showcase: { heading: "Built here", text: "Robin built this.", facts: [{ count: "pull-requests", label: "pull requests" }] } });
  for (const job of ["staging", "production-plan", "production"]) {
    let p;
    assert.doesNotThrow(() => { p = checkJob(job, { ...agreeing(job), POLYPHONY_OVERTURE_SITE: site }, { placeholders: new Set(OVERTURE_SITE_PLACEHOLDERS) }); }, job);
    // A shallow clone can't count, and says so; anything else about the site is a regression.
    const about = p.filter((x) => x.includes("POLYPHONY_OVERTURE_SITE"));
    assert.ok(about.every((x) => x.includes("counts can't be read here")), about.join("; "));
  }
});

// OPS-0005 PR 2 (D-397): the backup keys in the deploy.
test("security: given each job, only staging and production hold the signing root and GitHub's recovery key", () => {
  for (const job of Object.keys(JOBS)) {
    assert.equal(secretNames(job).includes("POLYPHONY_BACKUP_SIGNING_ROOT"), ["staging", "production"].includes(job), job);
    assert.equal(optionalSecretNames(job).includes("POLYPHONY_RECOVERY_KEY"), ["staging", "production"].includes(job), job);
    // A deploy that restores nothing never waits for it.
    assert.ok(!requiredNames(job).includes("POLYPHONY_RECOVERY_KEY"), job);
  }
  const jobs = readFileSync(join(ROOT, ".github/workflows/deploy.yml"), "utf8").split(/^  (?=[a-z-]+:$)/m);
  assert.deepEqual(jobs.filter((j) => j.includes("secrets.POLYPHONY_RECOVERY_KEY")).map((j) => j.slice(0, j.indexOf(":"))), ["staging", "production"]);
  for (const n of ["POLYPHONY_BACKUP_SIGNING_ROOT", "POLYPHONY_RECOVERY_KEY"]) assert.ok(!PLAN_MIRRORED_VARS.includes(n), n);
});

test("given a deploying job whose recovery key is missing, damaged or not the one copies are sealed to, then it warns and goes on, and never says the key", () => {
  const github = newIdentity();
  const recipients = JSON.stringify([recipientEntry("owner", newIdentity()), recipientEntry("github", github)]);
  for (const job of ["staging", "production"]) {
    const warn = (key) => jobWarnings(job, { POLYPHONY_BACKUP_RECIPIENTS: recipients, POLYPHONY_RECOVERY_KEY: key, [READ_KEY]: "0a0a0a0a0a0a0a0a0a0a0a0a1:a-reading-key" });
    // As the bootstrap stores it (bootstrap.test.mjs holds it to the same shape), not the bare key.
    const other = newIdentity();
    assert.deepEqual(warn(stored(github)), []);
    assert.deepEqual(warn(stored(github, [other])), []);
    const damaged = [github, stored(github).slice(0, -1), stored(github).replace(github, github.slice(0, -1)), JSON.stringify({ current: { id: recipientEntry("github", other).id, identity: github }, accepted: [] }), JSON.stringify({ current: JSON.parse(stored(github)).current }), "null"];
    for (const [key, said] of [[undefined, /is not set/], ["", /is not set/], ...damaged.map((d) => [d, /doesn't hold a whole recovery key/]), [stored(other), /isn't the key that POLYPHONY_BACKUP_RECIPIENTS names/], [stored(other, [github]), /isn't the key that/]]) {
      const [w, ...more] = warn(key);
      assert.match(w, said);
      assert.deepEqual(more, []);
      for (const v of [key, github, other]) if (v) assert.ok(!w.includes(v));
    }
  }
  for (const job of ["production-plan", "drift", "staging-live"]) assert.deepEqual(jobWarnings(job, {}), []);
});

test("security: given a deploying job, then each recovery key inside the secret is masked on its own, and no other job says a word", () => {
  const [now, before] = [newIdentity(), newIdentity()];
  const env = { POLYPHONY_RECOVERY_KEY: stored(now, [before]) };
  for (const job of ["staging", "production"]) {
    const r = spawnSync(process.execPath, [join(ROOT, "development/scripts/deploy/lib/config.mjs"), "masks", job], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
    assert.equal(r.status, 0, r.stderr);
    for (const k of [now, before]) assert.ok(r.stdout.split("\n").includes(`::add-mask::${k}`), job);
    assert.deepEqual(derivedMasks(job, { POLYPHONY_RECOVERY_KEY: "damaged" }, () => []), []);
  }
  assert.deepEqual(derivedMasks("production-plan", env, () => []), []);
});

test("security: given a deploying job whose signing root is missing, malformed, the stand-in or another environment's, the check refuses before anything runs, naming the variable only", () => {
  for (const [job, other] of [["staging", "production"], ["production", "staging"]]) {
    const good = agreeing(job);
    assert.deepEqual(checkJob(job, good), []);
    const root = (v) => checkJob(job, { ...good, POLYPHONY_BACKUP_SIGNING_ROOT: v }).join("\n");
    assert.match(root(""), /POLYPHONY_BACKUP_SIGNING_ROOT not set/);
    assert.match(root("not-a-root"), /POLYPHONY_BACKUP_SIGNING_ROOT is not set or isn't 32 bytes/);
    assert.match(root(SIGNING_ROOT_STAND_IN), /public stand-in/);
    assert.match(root(backup(other).POLYPHONY_BACKUP_SIGNING_ROOT), /don't belong together/);
    for (const v of ["not-a-root", SIGNING_ROOT_STAND_IN]) assert.ok(!root(v).includes(v));
  }
});

test("given production-plan with public halves that lack a component, the gap shows before the approval", () => {
  const good = { ...agreeing("production"), ...full("production-plan"), ...backup("production") };
  assert.deepEqual(checkJob("production-plan", good), []);
  const v = JSON.parse(good.POLYPHONY_BACKUP_VERIFYING_KEYS);
  assert.match(checkJob("production-plan", { ...good, POLYPHONY_BACKUP_VERIFYING_KEYS: JSON.stringify({ ...v, current: v.current.slice(1) }) }).join("\n"), /no key for fermata; run the bootstrap/);
});

// OPS-0005 PR 5 (D-399): the backup Worker's Backblaze key in the deploy.
test("security: given each job, only staging and production hold the keys that add and read files at Backblaze, and no job waits for the reading one", () => {
  for (const job of Object.keys(JOBS)) {
    assert.equal(secretNames(job).includes(ADD_KEY), ["staging", "production"].includes(job), job);
    assert.equal(optionalSecretNames(job).includes(READ_KEY), ["staging", "production"].includes(job), job);
    assert.ok(!requiredNames(job).includes(READ_KEY), job);
  }
  const jobs = readFileSync(join(ROOT, ".github/workflows/deploy.yml"), "utf8").split(/^  (?=[a-z-]+:$)/m);
  assert.deepEqual(jobs.filter((j) => j.includes(`secrets.${READ_KEY}`)).map((j) => j.slice(0, j.indexOf(":"))), ["staging", "production"]);
  for (const n of [ADD_KEY, READ_KEY]) assert.ok(!PLAN_MIRRORED_VARS.includes(n), n);
});

test("security: given a deploying job whose Backblaze key is missing, half a key, the account's master key or the stand-in, the check refuses, naming the variable only", () => {
  for (const job of ["staging", "production"]) {
    const good = agreeing(job);
    assert.deepEqual(checkJob(job, good), []);
    const check = (v) => checkJob(job, { ...good, [ADD_KEY]: v }).join("\n");
    assert.match(check(""), /POLYPHONY_BACKUP_OUTSIDE_KEY not set/);
    for (const v of ["half-a-key", "0a0a0a0a0a0a0a0a0a0a0a0a1:", "0a0a0a0a0a0a:the-master-key"]) {
      assert.match(check(v), /POLYPHONY_BACKUP_OUTSIDE_KEY isn't a Backblaze application key/, v);
      assert.ok(!check(v).includes(v), v);
    }
    assert.match(check(OUTSIDE_KEY_STAND_IN), /public stand-in/);
    assert.ok(!check(OUTSIDE_KEY_STAND_IN).includes(OUTSIDE_KEY_STAND_IN));
  }
});

test("given a deploying job whose key to read Backblaze is missing, half a key or the account's master key, then it warns and goes on, and never says the key", () => {
  const github = newIdentity();
  const env = { POLYPHONY_BACKUP_RECIPIENTS: JSON.stringify([recipientEntry("owner", newIdentity()), recipientEntry("github", github)]), POLYPHONY_RECOVERY_KEY: stored(github) };
  for (const job of ["staging", "production"]) {
    assert.deepEqual(jobWarnings(job, { ...env, [READ_KEY]: "0a0a0a0a0a0a0a0a0a0a0a0a1:a-reading-key" }), []);
    for (const key of [undefined, "", "half-a-key", "0a0a0a0a0a0a:the-master-key"]) {
      const [w, ...more] = jobWarnings(job, { ...env, [READ_KEY]: key });
      assert.match(w, /^POLYPHONY_BACKUP_OUTSIDE_READ_KEY is not set, or isn't a Backblaze application key.*This deploy goes on/);
      assert.deepEqual(more, []);
      if (key) assert.ok(!w.includes(key));
    }
  }
});

// PLAT-0025 PR 2 (D-428): private settings are secrets.
const SETTINGS = JSON.parse(readFileSync(new URL("../../../repo-settings/settings.json", import.meta.url), "utf8"));
const NEEDS_PRIVATE = ["staging", "production-plan", "production"];

/** The names in settings.json's variables, everywhere, that nobody listed as public. */
const unlisted = (settings) => [...new Set([...settings.variables, ...Object.values(settings.environments).flatMap((e) => e.variables)])].filter((n) => !PUBLIC_VARS.includes(n));

test("security: given settings.json, every variable of every environment and the repository is on the public list, and one nobody listed is found", () => {
  assert.deepEqual(unlisted(SETTINGS), []);
  const more = structuredClone(SETTINGS);
  more.environments.drift.variables.push("POLYPHONY_NEW_LIMIT");
  assert.deepEqual(unlisted(more), ["POLYPHONY_NEW_LIMIT"]);
});

test("security: given the two lists, no setting is on both, and every setting a placeholder needs is on exactly one", () => {
  assert.deepEqual(PRIVATE_CONFIG.filter((n) => PUBLIC_VARS.includes(n)), []);
  for (const n of Object.keys(CONDITIONAL_VARS)) assert.equal([PRIVATE_CONFIG, PUBLIC_VARS].filter((l) => l.includes(n)).length, 1, n);
  for (const n of PRIVATE_CONFIG) assert.ok(Object.hasOwn(CONDITIONAL_VARS, n), `${n} is judged at a job's start`);
});

test("security: given settings.json and the jobs, the private settings are secrets of the three jobs that fill a Worker's config, masked there first, and of no other", () => {
  for (const [env, e] of Object.entries(SETTINGS.environments)) assert.deepEqual(PRIVATE_CONFIG.filter((n) => e.secrets.includes(n)), NEEDS_PRIVATE.includes(env) ? [...PRIVATE_CONFIG] : [], env);
  for (const job of Object.keys(JOBS)) assert.deepEqual(optionalSecretNames(job).filter((n) => PRIVATE_CONFIG.includes(n)), NEEDS_PRIVATE.includes(job) ? [...PRIVATE_CONFIG] : [], job);
});

test("security: given a private setting that is missing or of more than one line, each of the three jobs refuses at its start, naming it and never its value", () => {
  for (const job of NEEDS_PRIVATE) {
    for (const n of PRIVATE_CONFIG) {
      const placeholders = new Set([CONDITIONAL_VARS[n][0]]);
      assert.match(checkJob(job, full(job), { placeholders }).join("\n"), new RegExp(`${n} not set`), `${job}: ${n}`);
      for (const eol of ["\n", "\r", "\r\n"]) {
        const p = checkJob(job, { ...full(job), [n]: `{${eol}"${SENTINEL}": 1}` });
        assert.match(p.join("\n"), new RegExp(`${n} has more than one line`), `${job}: ${n}`);
        assert.ok(!p.join("\n").includes(SENTINEL), p.join("\n"));
      }
    }
  }
});

const CONFIG_MJS = fileURLToPath(new URL("../../../deploy/lib/config.mjs", import.meta.url));
const CLI_MJS = fileURLToPath(new URL("../../../deploy/lib/cli.mjs", import.meta.url));
const PASS = "a-made-up-passphrase-of-some-length";
const privateValues = Object.fromEntries(PRIVATE_CONFIG.map((n, i) => [n, `{"${SENTINEL}":${i}}`]));
/** Runs the real `config.mjs exec` for a job, as deploy_root does. */
function exec(job, args, env = {}) {
  return spawnSync(process.execPath, [CONFIG_MJS, "exec", job, "production", ...args], { encoding: "utf8", env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, ...full(job), TF_STATE_PASSPHRASE: PASS, ...privateValues, ...env } });
}

test("security: given any root's command in any job, its environment holds no private setting, under its name or as a value", () => {
  for (const job of NEEDS_PRIVATE) {
    for (const root of Object.keys(JOBS[job].roots)) {
      const r = rootEnv(job, root, { ...full(job), ...privateValues });
      assert.ok(r.ok, r.reason);
      for (const n of PRIVATE_CONFIG) assert.equal(r.env[n], undefined, `${job}/${root}: ${n}`);
      for (const v of Object.values(privateValues)) assert.ok(!Object.values(r.env).includes(v), `${job}/${root}`);
    }
  }
  const seen = exec("production", ["--", "env"]);
  assert.equal(seen.status, 0, seen.stderr);
  for (const n of PRIVATE_CONFIG) assert.ok(!seen.stdout.includes(n), n);
});

test("security: given --with-private, only this deploy's own cli.mjs is run, and any other command is refused before it starts", () => {
  for (const command of [["env"], ["node", "-p", "process.env"], ["node", "/tmp/cli.mjs"], [CLI_MJS, "x"], ["bash", CLI_MJS], ["node", "--import=/tmp/x.mjs", CLI_MJS]]) {
    const r = exec("production", ["--with-private", "--", ...command]);
    assert.equal(r.status, 1, command.join(" "));
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /--with-private is only for/);
  }
});

test("security: given the approved fingerprint, production refuses a private setting that differs or is absent, naming it and the command that stores it, and never a value (D-373)", () => {
  const cli = (job, args, env) => exec(job, ["--with-private", "--", "node", CLI_MJS, ...args], env);
  // The variables are the same in both jobs; only what production-plan's copy of the settings says can differ.
  const same = Object.fromEntries(PLAN_MIRRORED_VARS.map((n) => [n, `same-${n}`]));
  const plan = cli("production-plan", ["config-fingerprint"], same);
  const parts = cli("production-plan", ["config-fingerprint", "--parts"], same);
  assert.equal(plan.status, 0, plan.stderr);
  const approved = { ...same, EXPECTED_CONFIG: plan.stdout.trim(), EXPECTED_CONFIG_PARTS: parts.stdout.trim().split("\n").join(";") };
  assert.equal(cli("production", ["config-check"], approved).status, 0);
  for (const n of PRIVATE_CONFIG) {
    const differs = cli("production", ["config-check"], { ...approved, [n]: `{"${SENTINEL}":"other"}` });
    assert.equal(differs.status, 1, n);
    assert.match(differs.stderr, new RegExp(`production's settings differ .*: ${n}\n`));
    assert.match(differs.stderr, /run private-config\.sh again/);
    assert.doesNotMatch(differs.stderr, /run the bootstrap/, "the bootstrap can't mend a private setting");
    const absent = cli("production", ["config-check"], { ...approved, [n]: "" });
    assert.equal(absent.status, 1);
    assert.match(absent.stderr, new RegExp(`refused: ${n} not set`));
    for (const args of [["config-fingerprint"], ["config-fingerprint", "--parts"]]) {
      const none = cli("production-plan", args, { ...same, [n]: "" });
      assert.equal(none.status, 1, `${n}: production-plan gives no fingerprint without it`);
      assert.equal(none.stdout, "");
      assert.match(none.stderr, new RegExp(`${n} not set`));
    }
    for (const r of [differs, absent]) assert.ok(!`${r.stdout}${r.stderr}`.includes(SENTINEL), "no value");
  }
  const variable = cli("production", ["config-check"], { ...approved, POLYPHONY_SITE_NAME: "another" });
  assert.match(variable.stderr, /: POLYPHONY_SITE_NAME\n/);
  assert.match(variable.stderr, /run the bootstrap/);
  assert.doesNotMatch(variable.stderr, /private-config\.sh/);
});
