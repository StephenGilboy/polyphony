#!/usr/bin/env node
// The deploy scripts' Node steps (INFRA-0004). Each reads only the
// environment it is given and prints no secret value; values it must hand to
// a child process are masked first (::add-mask::) and passed in that child's
// environment only.
//
// Usage:
//   cli.mjs summary <root> <plan.json>         addresses and actions
//   cli.mjs digest <production.json> <shared.json>   D-171 (TF_VAR_state_passphrase: production's)
//   cli.mjs digest-parts <production.json> <shared.json> [indent]   the digest's keyed parts (FU-665)
//   cli.mjs config-fingerprint [--parts [indent]]   D-373, D-428: the mirrored variables' and the private settings' keyed fingerprint (TF_VAR_state_passphrase: production's)
//   cli.mjs config-check                        D-373: refuses unless they give EXPECTED_CONFIG (and names those differing from EXPECTED_CONFIG_PARTS)
//   cli.mjs may-promote                         the promotion rule (GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA)
//   cli.mjs notifications-readable              fails unless the job's token can list notification
//                                               policies (OPS-0004; run through deploy_root <job> shared)
//   cli.mjs drift-enabled                       fails unless drift.yml and live-nightly.yml are enabled (D-172, D-250)
//   cli.mjs dry-run --offline <staging|production>   the release dry run from the repo (PLAT-0021)
//   cli.mjs dry-run production --plan <production.json> --turnstile <file> --storage <file>
//                                               the production job's dry run before its first apply,
//                                               with production's values (PLAT-0021 PR 2); the facts
//                                               files may be missing (production-facts.sh failed)
//   cli.mjs workers staging --result <file> --access <file> --storage <file>
//                                               deploy Workers through the guard, with staging's
//                                               Access facts and storage ids (access-facts.sh); apply
//                                               D1 migrations first, prepare held Workers' storage
//                                               and write staging's seeds (REP-0007)
//   cli.mjs workers production --result <file>
//   cli.mjs with-workers-dev <staging|production> -- <command...>
//                                               runs it with POLYPHONY_WORKERS_DEV_SUBDOMAIN and
//                                               POLYPHONY_PREVIEW_VERSIONS (each Worker's live version
//                                               ids), when the environment has Workers (OPS-0003)
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { approvedCopies, copiesOutput, digestParts, jobOutputDigest, planDigest, summaryLines } from "./plan-digest.mjs";
import { isMainPushRun, mayPromote, passedFromRuns } from "./promotion.mjs";
import { ghApi } from "./github.mjs";
import { cfApi } from "./cf-api.mjs";
import { bindsOtherStores, boundNameProblems, deployWorkers, liveComponentsFor, readConfigs, repoComponentsFor } from "./workers.mjs";
import { CLAIMS_SEED, readManifest } from "./generated.mjs";
import { beforeApprovalVars, checkRelease, factsBeforeApply, releaseLines, resolveRelease } from "./dry-run.mjs";
import { TURNSTILE_COMPONENTS, turnstileOutputs } from "./production-facts.mjs";
import { absentSettings, configFingerprint, fingerprintParts, fingerprintProblem } from "./config-fingerprint.mjs";

import { ADD_KEY, READ_KEY } from "../../backup/lib/outside-key.mjs";
import { RECIPIENTS, RECOVERY_KEY, SIGNING_ROOT, VERIFYING_KEYS } from "../../backup/lib/recovery-keys.mjs";
import { HELD_BACK, PLAN_MIRRORED_VARS, childEnv, maskLines } from "./config.mjs";
import { ACCESS_VARS, FUGUE_CONFIG_VAR, GRANT_LIMIT_VAR, HEALTH_POLICY_VAR, LIFETIMES_VAR, OAUTH_LIMIT_VAR, PAGE_LIMIT_VAR, PRIVATE_CONFIG, SIGN_IN_LIMITS_VAR, OVERTURE_CHAT_VAR, OVERTURE_SITE_VAR, OVERTURE_TURNSTILE_SITEKEY_VAR, STORAGE_IDS_VAR, TONIC_FRAME_VAR, TURNSTILE_SITEKEY_VAR, accessFactsFrom, storageFactsFrom } from "../../environments/lib/guard.mjs";
import { LIVE_COMPONENTS_VAR, MCP_SERVER_NAME_VAR, deployConfigGaps, turnstileKeyProblem } from "../../environments/lib/rules.mjs";
import { readDeployConfig, workerName } from "../../../../edge/packages/testkit/src/environments.ts";
import { runFermataD1Check } from "../checks/fermata-d1.mjs";
import { runFugueD1Check } from "../checks/fugue-d1.mjs";
import { runRepertoireD1Check } from "../checks/repertoire-d1.mjs";
import { REPERTOIRE_CONFIG_VAR, readRepertoireConfig, repertoireMasks, repertoireSourcesFrom } from "../../environments/lib/repertoire.mjs";

// The guard reads the D-104 config itself, so before the approval it gets the identity stand-ins (never the held-back ones, as ever).
const identityStandIns = (vars) => Object.fromEntries(["POLYPHONY_OWNER_EMAIL", "POLYPHONY_ACCESS_OWNER_IDENTITY"].filter((n) => !HELD_BACK.includes(n)).map((n) => [n, vars[n]]));

// What development/live/lib/main.mjs reads as "the account has no workers.dev
// subdomain" (deploy.test.sh's reachability scenario pins the pair).
const NO_SUBDOMAIN = "-";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const WORKERS = join(REPO, "edge/workers");
const GUARD = join(REPO, "development/scripts/environments/wrangler.mjs");
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const mask = (v) => {
  // One mask a line, each escaped as the runner decodes it (maskLines).
  if (process.env.GITHUB_ACTIONS === "true") for (const line of maskLines(String(v).split("\n").filter(Boolean))) console.log(line);
};
const gh = () => ghApi({ token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY });

// The guard's environment: the job's, without the state credentials and
// passphrases (wrangler needs only the token, the account id and D-104's config),
// and without the held-back secrets (the Subject pepper, the Owner TOTP
// secret and production's claims seed; INFRA-0006, D-388): a Worker gets
// those, or what is derived from them, only through the 0600 bulk file.
function guardEnv() {
  const env = childEnv(process.env);
  for (const k of Object.keys(env)) if (/^(TF_|AWS_|SHARED_|STAGING_|PRODUCTION_|GH_SETTINGS)/.test(k) || k === "GITHUB_TOKEN") delete env[k];
  // Staging's Access facts and storage ids come only from staging's state (accessFacts, storageFacts), never the job's environment.
  for (const k of Object.values(ACCESS_VARS)) delete env[k];
  delete env[STORAGE_IDS_VAR];
  // Production's Turnstile sitekeys come only from production's state (turnstileFacts, CAD-0005, OVT-0007).
  for (const k of Object.values(SITEKEY_VARS)) delete env[k];
  return env;
}

// Each Worker's production sitekey var, which the guard reads to fill its placeholder.
const SITEKEY_VARS = { fermata: TURNSTILE_SITEKEY_VAR, overture: OVERTURE_TURNSTILE_SITEKEY_VAR };

/** The guard's sitekey vars from production's Turnstile pairs (only the components that have one). */
function sitekeyVars(pairs) {
  return Object.fromEntries(Object.entries(pairs ?? {}).map(([c, p]) => [SITEKEY_VARS[c], p.sitekey]));
}

/** Each Worker's production Turnstile secret, by component. */
function turnstileSecrets(pairs) {
  return Object.fromEntries(Object.entries(pairs ?? {}).map(([c, p]) => [c, p.secret]));
}

// Production's Turnstile pairs by component, from the file production-facts.sh
// wrote (CAD-0005, FU-497; Overture's chat, OVT-0007), checked as the guard and
// each Worker check them. `all`: every TURNSTILE_COMPONENTS widget must be
// there (after the apply); the dry run before it takes what state has. Each
// secret is masked before anything runs; a refusal names no value.
function turnstileFacts(file, { all }) {
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("production's Turnstile pairs can't be read (production-facts.sh writes them)");
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) throw new Error("production's Turnstile pairs can't be read (production-facts.sh writes them)");
  const unknown = Object.keys(doc).filter((c) => !TURNSTILE_COMPONENTS.includes(c));
  if (unknown.length) throw new Error(`production's Turnstile pairs name Workers without a widget: ${unknown.join(", ")}`);
  const out = {};
  for (const c of TURNSTILE_COMPONENTS) {
    if (!Object.hasOwn(doc, c)) {
      if (all) throw new Error(`production's state has no ${c} Turnstile pair (${turnstileOutputs(c).join(" and ")})`);
      continue;
    }
    for (const [v, what] of [[doc[c]?.sitekey, "sitekey"], [doc[c]?.secret, "secret"]]) {
      const problem = turnstileKeyProblem(v, `production's ${c} Turnstile ${what}`);
      if (problem !== null) throw new Error(problem);
    }
    mask(doc[c].secret);
    out[c] = { sitekey: doc[c].sitekey, secret: doc[c].secret };
  }
  return out;
}

// The environment's storage ids by component, from the file access-facts.sh (staging) or production-facts.sh wrote, checked as the guard checks them (FER-0004, CAD-0005).
function storageFacts(file, env = "staging") {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    throw new Error(`${env}'s storage ids can't be read (${env === "staging" ? "access-facts.sh" : "production-facts.sh"} writes them)`);
  }
  const r = storageFactsFrom({ [STORAGE_IDS_VAR]: raw });
  if (!r.ok || r.value === undefined) throw new Error(`${env}'s storage ids: ${r.ok ? "missing" : r.reason}`);
  return { [STORAGE_IDS_VAR]: JSON.stringify(r.value) };
}

// The storage check each prepared Worker gets (FU-440), and each deployed one after its migrations (D-356):
// exec runs one atomic batch through the guard.
const STORAGE_CHECKS = { fermata: runFermataD1Check, "motif-fugue": runFugueD1Check, "motif-repertoire": runRepertoireD1Check };

// Staging's seeds (REP-0007), loaded only when one runs: a seed loads its Motif's WASM and its Worker's SQL,
// which no production job needs.
const STAGING_SEEDS = { "motif-repertoire": async () => (await import("../../../live/repertoire/staging-seed/seed.mjs")).seedStaging };

// Staging's Access facts, from the file access-facts.sh wrote, checked as the
// guard checks them, then masked (CAD-0002). A refusal names no value.
function accessFacts(file) {
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("staging's Access facts can't be read (access-facts.sh writes them)");
  }
  const r = accessFactsFrom({ [ACCESS_VARS.teamDomain]: doc?.teamDomain, [ACCESS_VARS.aud]: doc?.aud, [ACCESS_VARS.ciClientId]: doc?.ciClientId, [ACCESS_VARS.mailCaptureAddress]: doc?.mailCaptureAddress });
  if (!r.ok || r.value === undefined || r.value.ciClientId === undefined || r.value.mailCaptureAddress === undefined) throw new Error(`staging's Access facts: ${r.ok ? "missing" : r.reason}`);
  mask(r.value.teamDomain);
  mask(r.value.aud);
  mask(r.value.ciClientId);
  mask(r.value.mailCaptureAddress);
  return { [ACCESS_VARS.teamDomain]: r.value.teamDomain, [ACCESS_VARS.aud]: r.value.aud, [ACCESS_VARS.ciClientId]: r.value.ciClientId, [ACCESS_VARS.mailCaptureAddress]: r.value.mailCaptureAddress };
}

function runWith(extra, argv) {
  if (argv[0] !== "--" || !argv[1]) throw new Error("expected -- <command...>");
  // The live hook and anything it starts never get the held-back secrets or a private setting (D-428).
  const env = childEnv(process.env);
  for (const n of PRIVATE_CONFIG) delete env[n];
  const r = spawnSync(argv[1], argv.slice(2), { env: { ...env, ...extra }, stdio: "inherit" });
  return r.status ?? 1;
}

// Runs wrangler through the guard for one Worker, in genv; `secret list` and `d1 execute` are piped back.
function guardFor(genv) {
  return (component, args) => {
    const piped = (args[0] === "secret" && args[1] === "list") || (args[0] === "d1" && args[1] === "execute");
    const r = spawnSync(process.execPath, ["--", GUARD, join(WORKERS, component), ...args], { env: genv, cwd: REPO, stdio: ["ignore", piped ? "pipe" : "inherit", "inherit"], encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    return { status: r.status ?? 1, stdout: piped ? r.stdout : "" };
  };
}

// The env-level config the guard deploys for a Worker: ids, issuer and the
// rest filled as the guard fills them. deployConfigGaps's result, every gap
// in reasons; the Workers step and the dry run share it (PLAT-0021), so the
// two can't drift.
function fillerFor({ env, genv, configs, live, vars = process.env }) {
  const hosts = readDeployConfig(vars);
  return (c) => {
    if (!hosts.ok) return { ok: false, reasons: ["the deploy config (D-104) doesn't read"] };
    const storage = storageFactsFrom(genv);
    // Every Access fact the guard fills (CAD-0002, D-280, INFRA-0007), read as the guard reads them.
    const access = env === "staging" ? accessFactsFrom(genv) : undefined;
    return deployConfigGaps(c, env, configs[c], hosts.value.hosts, {
      access: access?.ok ? access.value : undefined,
      ownerSubjectId: vars.POLYPHONY_OWNER_SUBJECT_ID,
      lifetimes: vars[LIFETIMES_VAR],
      signInLimits: vars[SIGN_IN_LIMITS_VAR],
      grantLimit: vars[GRANT_LIMIT_VAR],
      pageLimit: vars[PAGE_LIMIT_VAR],
      healthPolicy: vars[HEALTH_POLICY_VAR],
      oauthLimit: vars[OAUTH_LIMIT_VAR],
      tonicFrame: vars[TONIC_FRAME_VAR],
      serverName: vars[MCP_SERVER_NAME_VAR],
      siteName: hosts.value.identity.POLYPHONY_SITE_NAME,
      ownerDisplayName: hosts.value.identity.POLYPHONY_OWNER_DISPLAY_NAME,
      overtureSite: vars[OVERTURE_SITE_VAR],
      turnstileSitekey: genv[TURNSTILE_SITEKEY_VAR],
      overtureChat: vars[OVERTURE_CHAT_VAR],
      overtureTurnstileSitekey: genv[OVERTURE_TURNSTILE_SITEKEY_VAR],
      liveComponents: live,
      contentLicence: hosts.value.identity.POLYPHONY_CONTENT_LICENCE,
      licenceHolder: hosts.value.identity.POLYPHONY_LICENCE_HOLDER,
      licenceRequestPointer: hosts.value.identity.POLYPHONY_LICENCE_REQUEST_POINTER,
      fugueConfig: vars[FUGUE_CONFIG_VAR],
      storage: storage.ok ? storage.value : undefined,
      backupRecipients: vars[RECIPIENTS],
      backupVerifyingKeys: vars[VERIFYING_KEYS],
      commit: vars.GITHUB_SHA,
    });
  };
}

/**
 * The Library config vars holds for env, judged by Repertoire's own loader (readRepertoireConfig), or
 * undefined when it holds none: a run that deploys Repertoire refuses that, any other doesn't need it.
 */
function libraryConfig(vars, env) {
  const raw = vars[REPERTOIRE_CONFIG_VAR];
  if (typeof raw !== "string" || raw === "") return undefined;
  return readRepertoireConfig(raw, repertoireSourcesFrom(vars), env);
}

// What the fingerprint covers (D-373, D-428), and the refusal for a private setting this process wasn't given.
const FINGERPRINTED = [...PLAN_MIRRORED_VARS, ...PRIVATE_CONFIG];
const absentReason = () => {
  const absent = absentSettings(PRIVATE_CONFIG, process.env);
  return absent.length ? `${absent.join(", ")} not set, so the config fingerprint would cover less than it says (D-428)` : null;
};

// Whether a component lost a store or its Worker (OPS-0005), read only. vars: the job's settings; a job that may
// hold GitHub's recovery key says so (holdsKey), and the others only name the copy that would be opened. Loaded only by the jobs that need it:
// it reads each Worker's own declaration, which needs edge/'s packages installed.
async function lossesIn({ env, components, prepared = [], configOf, api, vars, holdsKey, beforeApply = false }) {
  // Production uses only the copies that production-plan named to the Owner.
  const approved = env === "production" && holdsKey ? approvedCopies(vars.EXPECTED_COPIES) : undefined;
  const { findLosses } = await import("../../backup/lib/losses.mjs");
  const { openersOf } = await import("../../backup/lib/restore.mjs");
  const { openOutside } = await import("../../backup/lib/bring-in.mjs");
  // Only a job reads the copies at Backblaze, and only when Cloudflare has none to use; the plan says that it would.
  const outside = holdsKey ? { beforeApply, open: () => openOutside(vars[READ_KEY]) } : {};
  const openers = openersOf({ recoveryKey: holdsKey ? (vars[RECOVERY_KEY] ?? "") : undefined, recipients: vars[RECIPIENTS] });
  return findLosses({ environment: env, components: [...components, ...prepared], prepared, configOf, api, verifyingKeys: vars[VERIFYING_KEYS], openers, approved, outside });
}

const commands = {
  summary([root, file]) {
    for (const l of summaryLines(root, readJson(file))) console.log(l);
    return 0;
  },
  digest([production, shared]) {
    console.log(jobOutputDigest(planDigest({ production: readJson(production), shared: readJson(shared) }, process.env.TF_VAR_state_passphrase)));
    return 0;
  },
  "digest-parts"([production, shared, indent = ""]) {
    for (const l of digestParts({ production: readJson(production), shared: readJson(shared) }, process.env.TF_VAR_state_passphrase)) console.log(`${indent}${l}`);
    return 0;
  },
  "config-fingerprint"([flag, indent = ""]) {
    const absent = absentReason();
    if (absent !== null) throw new Error(absent);
    if (flag === "--parts") {
      for (const l of fingerprintParts(FINGERPRINTED, process.env, process.env.TF_VAR_state_passphrase)) console.log(`${indent}${l}`);
      return 0;
    }
    if (flag !== undefined) throw new Error("usage: config-fingerprint [--parts [indent]]");
    console.log(configFingerprint(FINGERPRINTED, process.env, process.env.TF_VAR_state_passphrase));
    return 0;
  },
  "config-check"() {
    const absent = absentReason();
    if (absent !== null) {
      console.error(`production: refused: ${absent}`);
      return 1;
    }
    const approvedParts = (process.env.EXPECTED_CONFIG_PARTS ?? "").split(";").map((l) => l.trim()).filter(Boolean);
    const p = fingerprintProblem({ names: FINGERPRINTED, privateNames: PRIVATE_CONFIG, env: process.env, passphrase: process.env.TF_VAR_state_passphrase, approved: process.env.EXPECTED_CONFIG, approvedParts });
    if (p === null) {
      console.log("production: its settings match the ones checked before the approval (D-373)");
      return 0;
    }
    for (const l of p) console.error(`production: refused: ${l}`);
    return 1;
  },
  async "may-promote"() {
    const api = gh();
    const history = await api.mainHistory();
    const sha = process.env.GITHUB_SHA;
    // The staging-live job's result in deploy.yml's push runs on main (D-172),
    // read only for this commit and newer ones on main (what the rule looks at).
    const ctx = { repo: process.env.GITHUB_REPOSITORY, defaultBranch: await api.defaultBranch(), workflow: await api.workflow("deploy.yml") };
    const at = history.indexOf(sha);
    const wanted = new Set(at < 0 ? [] : history.slice(0, at + 1));
    const runs = (await api.mainPushRuns("deploy.yml")).filter((r) => wanted.has(r.head_sha) && isMainPushRun(r, ctx));
    const jobsByRun = {};
    for (const r of runs) jobsByRun[r.id] = await api.runJobs(r.id);
    const r = mayPromote({ sha, history, passed: passedFromRuns({ ...ctx, runs, jobsByRun }) });
    if (!r.ok) {
      console.error(`production: refused: ${r.reason}`);
      return 1;
    }
    console.log(`production: ${process.env.GITHUB_SHA.slice(0, 12)} is the newest commit that passed staging-live`);
    return 0;
  },
  // OPS-0004: the shared root's alert policies need the job's token to reach
  // notification policies (Write for production, Read for the plan). A token
  // minted before OPS-0004 lacks it; say so before any plan or apply.
  async "notifications-readable"() {
    const api = cfApi({ token: process.env.CLOUDFLARE_API_TOKEN, accountId: process.env.TF_VAR_account_id });
    if (await api.canReadNotificationPolicies()) {
      console.log("notifications: the job's token can read notification policies");
      return 0;
    }
    console.error("notifications: refused: the job's Cloudflare token can't read notification policies, which the shared root's alerts need (OPS-0004). Re-run the bootstrap, which brings the token's permissions in line with its spec; nothing was planned or applied.");
    return 1;
  },
  async "drift-enabled"() {
    const api = gh();
    // A scheduled workflow GitHub (or anyone with Actions write) has disabled
    // can't report itself: drift.yml (D-172) and the nightly live checks (D-250).
    for (const [file, what] of [
      ["drift.yml", "the weekly drift check can't report itself while disabled; enable it (D-172)"],
      ["live-nightly.yml", "the nightly live checks can't report drift or an expiring credential while disabled; enable it (D-250)"],
    ]) {
      const state = await api.workflowState(file);
      if (state !== "active") {
        console.error(`${file} is ${state}: ${what}`);
        return 1;
      }
      console.log(`${file} is enabled`);
    }
    return 0;
  },
  async workers([env, flag, resultFile, factsFlag, factsFile, storageFlag, storageFile, ...extra]) {
    const usage = "usage: workers staging --result <file> --access <file> --storage <file> | workers production --result <file> --turnstile <file> --storage <file>";
    if (!["staging", "production"].includes(env) || flag !== "--result" || !resultFile || extra.length) throw new Error(usage);
    // Staging's Access facts, or production's Turnstile pair (CAD-0005), then the environment's storage ids.
    if (factsFlag !== (env === "staging" ? "--access" : "--turnstile") || !factsFile || storageFlag !== "--storage" || !storageFile) throw new Error(usage);
    const accessFile = env === "staging" ? factsFile : undefined;
    const turnstile = env === "production" ? turnstileFacts(factsFile, { all: true }) : undefined;
    const sha = String(process.env.GITHUB_SHA ?? "");
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("GITHUB_SHA is not a full commit SHA");
    const { components, stagingOnly, held, prepare } = repoComponentsFor(REPO, env);
    const manifest = readManifest(readJson(join(REPO, "development/scripts/deploy/secrets.json")));
    const passphrase = env === "staging" ? process.env.TF_STATE_PASSPHRASE : undefined;
    // The environment's whole deploy list, not this run's changes: what Overture's privacy notice lists (OVT-0009).
    const live = JSON.stringify(liveComponentsFor(components));
    const genv = { ...guardEnv(), [LIVE_COMPONENTS_VAR]: live, ...storageFacts(storageFile, env), ...(env === "staging" ? accessFacts(accessFile) : sitekeyVars(turnstile)) };
    const guard = guardFor(genv);
    const configs = readConfigs(REPO, [...components, ...prepare]);
    const api = components.length || prepare.length ? cfApi({ token: process.env.CLOUDFLARE_API_TOKEN, accountId: process.env.CLOUDFLARE_ACCOUNT_ID }) : null;
    // The env-level config the guard deploys, so FU-450 reads real ids; any gap stops the run, naming the first.
    const fill = fillerFor({ env, genv, configs, live });
    const filled = (c) => {
      const g = fill(c);
      if (!g.ok) throw new Error(`${c}: ${g.reasons[0]}`);
      return g.value.env[env];
    };
    const checkNames = async (c) => boundNameProblems({ config: filled(c), env, api, component: c });
    const checkLosses = () => lossesIn({ env, components, prepared: prepare, configOf: filled, api, vars: process.env, holdsKey: true });
    const bindsElsewhere = async (c) => bindsOtherStores(filled(c), await api.workerBindings(`polyphony-${c}-${env}`));
    const checkStorage = async (c, mode) => {
      const check = STORAGE_CHECKS[c];
      if (check === undefined) return [`no storage check for ${c}`];
      // deployWorkers has already checked this Worker's bound names (FU-450), before any migration.
      const binding = (configs[c]?.env?.[env]?.d1_databases ?? [])[0]?.binding ?? "DB";
      return check(async (statements) => {
        const r = guard(c, ["d1", "execute", binding, "--remote", "--json", "--command", statements.join(";\n"), "--env", env]);
        if (r.status !== 0) return { ok: false, rows: [] };
        try {
          const out = JSON.parse(r.stdout);
          const last = Array.isArray(out) ? out[out.length - 1] : undefined;
          return { ok: last?.success !== false, rows: Array.isArray(last?.results) ? last.results : [] };
        } catch {
          return { ok: false, rows: [] };
        }
      }, { schemaOnly: mode === "schema" });
    };
    // After the bound-name check (FU-450), so the id is this Worker's own staging database.
    const seedStorage = async (c) => {
      const seed = await STAGING_SEEDS[c]();
      const id = filled(c).d1_databases[0].database_id;
      return (await seed({ env, write: (statements) => api.d1Batch(id, statements) })).length;
    };
    // Read here, in this process, for a subject-pepper, owner-email or owner-totp row; never in genv.
    const subjectPepper = process.env.POLYPHONY_SUBJECT_PEPPER;
    const ownerEmail = process.env.POLYPHONY_OWNER_EMAIL;
    const ownerTotpSecret = process.env.POLYPHONY_OWNER_TOTP_SECRET;
    // Production's claims seed (D-388), read here like the TOTP secret; held back from genv and every child.
    const claimsSeed = env === "production" ? process.env[CLAIMS_SEED] : undefined;
    // The environment's own Library config (REP-0007, D-400), held back from genv and every child too: its
    // private terms are masked one by one (deploy_init did so first; again here), then it is judged.
    for (const t of repertoireMasks(process.env[REPERTOIRE_CONFIG_VAR])) mask(t);
    const repertoireConfig = libraryConfig(process.env, env);
    const r = await deployWorkers({ components, env, sha, guard, api, manifest, passphrase, claimsSeed, subjectPepper, ownerEmail, ownerTotpSecret, turnstileSecrets: turnstileSecrets(turnstile), repertoireConfig, backupSigningRoot: process.env[SIGNING_ROOT], backupOutsideKey: process.env[ADD_KEY], checkNames, checkLosses, bindsElsewhere, stagingOnly, held, prepare, configs, checkStorage, storageChecked: Object.keys(STORAGE_CHECKS), seeded: env === "staging" ? Object.keys(STAGING_SEEDS) : [], seedStorage, mask });
    for (const l of r.lines) console.log(`workers: ${l}`);
    writeFileSync(resultFile, JSON.stringify({ deployed: r.deployed, skipped: r.skipped }));
    return 0;
  },
  // PLAT-0021: the release dry run from the repo alone (deploy lists, secrets manifest); names only.
  // PR 2: production's, before the job's first apply, with its real values; reads only (state facts, secret names, a bundle).
  async "dry-run"([mode, env, ...extra]) {
    const usage = "usage: dry-run --offline <staging|production> | dry-run production --plan <production.json> --turnstile <file> --storage <file> [--before-approval <copies file>]";
    const manifest = readManifest(readJson(join(REPO, "development/scripts/deploy/secrets.json")));
    if (mode === "--offline") {
      if (!["staging", "production"].includes(env) || extra.length) throw new Error(usage);
      const r = resolveRelease({ env, ...repoComponentsFor(REPO, env), manifest });
      for (const l of releaseLines(env, r)) console.log(`dry-run: ${l}`);
      return r.problems.length ? 1 : 0;
    }
    const [planFile, turnstileFlag, turnstileFile, storageFlag, storageFile, ...more] = extra;
    const beforeApproval = more.length === 2 && more[0] === "--before-approval";
    if (mode !== "production" || env !== "--plan" || !planFile || turnstileFlag !== "--turnstile" || !turnstileFile || storageFlag !== "--storage" || !storageFile || (more.length && !beforeApproval)) throw new Error(usage);
    // D-373: before the approval, production-plan's run goes through rootEnv (its read-only token as
    // CLOUDFLARE_API_TOKEN, the account id as TF_VAR_account_id, no identity or held-back secret), and the
    // secrets the dry run reads are named stand-ins.
    const before = beforeApproval ? beforeApprovalVars(process.env) : { vars: process.env, lines: [], problems: [] };
    const vars = before.vars;
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? (beforeApproval ? process.env.TF_VAR_account_id : undefined);
    const { components, stagingOnly, held } = repoComponentsFor(REPO, "production");
    // production-facts.sh leaves no file when it can't read a fact (a new one this run's plan makes, or a real gap).
    const turnstile = existsSync(turnstileFile) ? turnstileFacts(turnstileFile, { all: false }) : null;
    const storage = existsSync(storageFile) ? JSON.parse(storageFacts(storageFile, "production")[STORAGE_IDS_VAR]) : null;
    const facts = factsBeforeApply({ turnstile, storage, plan: readJson(planFile), components });
    const live = JSON.stringify(liveComponentsFor(components));
    const genv = { ...guardEnv(), [LIVE_COMPONENTS_VAR]: live, [STORAGE_IDS_VAR]: JSON.stringify(facts.storage), ...sitekeyVars(facts.turnstile), ...(accountId ? { CLOUDFLARE_ACCOUNT_ID: accountId } : {}), ...(beforeApproval ? identityStandIns(vars) : {}) };
    const guard = guardFor(genv);
    const fill = fillerFor({ env: "production", genv, configs: readConfigs(REPO, components), live, vars });
    const api = components.length ? cfApi({ token: process.env.CLOUDFLARE_API_TOKEN, accountId }) : null;
    const existing = async (c) => {
      let tag;
      try {
        tag = await api.liveTag(`polyphony-${c}-production`);
      } catch {
        throw new Error(`${c}: its live version can't be read`);
      }
      if (tag === null) return [];
      const r = guard(c, ["secret", "list", "--format", "json", "--env", "production"]);
      if (r.status !== 0) throw new Error(`${c}: wrangler secret list failed`);
      return JSON.parse(r.stdout || "[]").map((s) => s.name);
    };
    // The real Library config after the approval, masked first; before it, the stand-in, which is never masked (D-400).
    if (!beforeApproval) for (const t of repertoireMasks(vars[REPERTOIRE_CONFIG_VAR])) mask(t);
    // Read here for planGenerated alone, as the Workers step reads them; never in genv, and only names leave.
    const secretsFor = { claimsSeed: vars[CLAIMS_SEED], subjectPepper: vars.POLYPHONY_SUBJECT_PEPPER, ownerEmail: vars.POLYPHONY_OWNER_EMAIL, ownerTotpSecret: vars.POLYPHONY_OWNER_TOTP_SECRET, turnstileSecrets: turnstileSecrets(facts.turnstile), repertoireConfig: libraryConfig(vars, "production"), backupSigningRoot: vars[SIGNING_ROOT], backupOutsideKey: vars[ADD_KEY] };
    const r = await checkRelease({ env: "production", components, stagingOnly, held, manifest, fill, bundle: (c) => guard(c, ["deploy", "--env", "production", "--dry-run"]).status, existing, secretsFor });
    // Before the approval, and again before the first apply: a store that is gone is still gone then, and what
    // the apply makes in its place would be in the way of Cloudflare's undelete. The one thing it may change is the
    // backup bucket, which an approved copy from Backblaze goes into; the run then stops here.
    const complete = components.filter((c) => fill(c).ok);
    const losses = await lossesIn({ env: "production", components: complete, configOf: (c) => fill(c).value.env.production, api, vars, holdsKey: !beforeApproval, beforeApply: true }).catch((e) => ({ lines: [], problems: [`the check for lost data failed: ${e.message}`] }));
    const problems = [...before.problems, ...facts.problems, ...r.problems, ...losses.problems];
    for (const l of releaseLines("production", { ...r, madeByRun: facts.madeByRun, standIns: [...losses.lines, ...before.lines], problems })) console.log(`dry-run: ${l}`);
    if (beforeApproval) writeFileSync(more[1], copiesOutput(losses.named ?? []));
    return problems.length ? 1 : 0;
  },
  // The subdomain and each Worker's live version ids for the live checks'
  // reachability scenarios (OPS-0003). Read only when the environment has
  // Workers; a Worker that doesn't exist gets no ids, which the scenario fails.
  // An account with no workers.dev subdomain gets "-" (never a DNS label), so
  // the scenario reports nothing to probe instead of a missing need.
  async "with-workers-dev"([env, ...argv]) {
    if (!["staging", "production"].includes(env)) throw new Error("usage: with-workers-dev <staging|production> -- <command...>");
    const extra = {};
    const { components } = repoComponentsFor(REPO, env);
    if (components.length) {
      const api = cfApi({ token: process.env.CLOUDFLARE_API_TOKEN, accountId: process.env.CLOUDFLARE_ACCOUNT_ID });
      const sub = await api.workersSubdomain();
      if (sub) {
        mask(sub);
        extra.POLYPHONY_WORKERS_DEV_SUBDOMAIN = sub;
      } else {
        extra.POLYPHONY_WORKERS_DEV_SUBDOMAIN = NO_SUBDOMAIN;
      }
      const versions = {};
      for (const c of components) {
        const name = workerName(c, env);
        if (!name.ok) throw new Error(name.reason);
        versions[name.value] = (await api.liveVersionIds(name.value)) ?? [];
      }
      extra.POLYPHONY_PREVIEW_VERSIONS = JSON.stringify(versions);
    }
    return runWith(extra, argv);
  },
};

const [cmd, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(commands, cmd)) {
  console.error("usage: cli.mjs summary|digest|may-promote|drift-enabled|dry-run|workers|with-workers-dev ...");
  process.exit(2);
}
try {
  process.exit(await commands[cmd](rest));
} catch (e) {
  console.error(`deploy: ${e.message}`);
  process.exit(1);
}
