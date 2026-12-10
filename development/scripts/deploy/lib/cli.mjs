#!/usr/bin/env node
// The deploy scripts' Node steps (INFRA-0004). Each reads only the
// environment it is given and prints no secret value; values it must hand to
// a child process are masked first (::add-mask::) and passed in that child's
// environment only.
//
// Usage:
//   cli.mjs summary <root> <plan.json>         addresses and actions
//   cli.mjs digest <production.json> <shared.json>   D-171 (TF_VAR_state_passphrase: production's)
//   cli.mjs may-promote                         the promotion rule (GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA)
//   cli.mjs notifications-readable              fails unless the job's token can list notification
//                                               policies (OPS-0004; run through deploy_root <job> shared)
//   cli.mjs drift-enabled                       fails unless drift.yml and live-nightly.yml are enabled (D-172, D-250)
//   cli.mjs workers staging --result <file> --access <file>   deploy Workers through the guard,
//                                               with staging's Access facts (access-facts.sh)
//   cli.mjs workers production --result <file>
//   cli.mjs with-staging-totp -- <command...>   runs it with POLYPHONY_STAGING_TOTP_SECRET (D-170)
//   cli.mjs with-workers-dev <staging|production> -- <command...>
//                                               runs it with POLYPHONY_WORKERS_DEV_SUBDOMAIN and
//                                               POLYPHONY_PREVIEW_VERSIONS (each Worker's live version
//                                               ids), when the environment has Workers (OPS-0003)
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { planDigest, summaryLines } from "./plan-digest.mjs";
import { isMainPushRun, mayPromote, passedFromRuns } from "./promotion.mjs";
import { ghApi } from "./github.mjs";
import { cfApi } from "./cf-api.mjs";
import { boundNameProblems, deployWorkers, repoComponentsFor } from "./workers.mjs";
import { deriveStagingTotpSecret, readManifest } from "./generated.mjs";
import { childEnv } from "./config.mjs";
import { readJsonc } from "../../environments/lib/jsonc.mjs";
import { workerName } from "../../../../edge/packages/testkit/src/environments.ts";
import { ACCESS_VARS, accessFactsFrom } from "../../environments/lib/guard.mjs";

// What development/live/lib/main.mjs reads as "the account has no workers.dev
// subdomain" (deploy.test.sh's reachability scenario pins the pair).
const NO_SUBDOMAIN = "-";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const WORKERS = join(REPO, "edge/workers");
const GUARD = join(REPO, "development/scripts/environments/wrangler.mjs");
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const mask = (v) => {
  if (process.env.GITHUB_ACTIONS === "true") for (const line of String(v).split("\n")) if (line) console.log(`::add-mask::${line}`);
};
const gh = () => ghApi({ token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY });

// The guard's environment: the job's, without the state credentials and
// passphrases (wrangler needs only the token, the account id and D-104's config),
// and without the held-back secrets (the Subject pepper, production's Owner
// TOTP secret and backup codes; INFRA-0006): a Worker gets those only through
// the 0600 bulk file.
function guardEnv() {
  const env = childEnv(process.env);
  for (const k of Object.keys(env)) if (/^(TF_|AWS_|SHARED_|STAGING_|PRODUCTION_|GH_SETTINGS)/.test(k) || k === "GITHUB_TOKEN") delete env[k];
  // Staging's Access facts come only from staging's state (accessFacts), never the job's environment.
  for (const k of Object.values(ACCESS_VARS)) delete env[k];
  return env;
}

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
  // The live hook and anything it starts never get the held-back secrets.
  const r = spawnSync(argv[1], argv.slice(2), { env: { ...childEnv(process.env), ...extra }, stdio: "inherit" });
  return r.status ?? 1;
}

const commands = {
  summary([root, file]) {
    for (const l of summaryLines(root, readJson(file))) console.log(l);
    return 0;
  },
  digest([production, shared]) {
    console.log(planDigest({ production: readJson(production), shared: readJson(shared) }, process.env.TF_VAR_state_passphrase));
    return 0;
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
  async workers([env, flag, resultFile, accessFlag, accessFile, ...extra]) {
    const usage = "usage: workers staging --result <file> --access <file> | workers production --result <file>";
    if (!["staging", "production"].includes(env) || flag !== "--result" || !resultFile || extra.length) throw new Error(usage);
    if (env === "staging" ? accessFlag !== "--access" || !accessFile : accessFlag !== undefined) throw new Error(usage);
    const sha = String(process.env.GITHUB_SHA ?? "");
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("GITHUB_SHA is not a full commit SHA");
    const { components, stagingOnly, held } = repoComponentsFor(REPO, env);
    const manifest = readManifest(readJson(join(REPO, "development/scripts/deploy/secrets.json")));
    const passphrase = env === "staging" ? process.env.TF_STATE_PASSPHRASE : undefined;
    const genv = { ...guardEnv(), ...(env === "staging" ? accessFacts(accessFile) : {}) };
    const guard = (component, args) => {
      const list = args[0] === "secret" && args[1] === "list";
      const r = spawnSync(process.execPath, ["--", GUARD, join(WORKERS, component), ...args], { env: genv, cwd: REPO, stdio: ["ignore", list ? "pipe" : "inherit", "inherit"], encoding: "utf8" });
      return { status: r.status ?? 1, stdout: list ? r.stdout : "" };
    };
    const api = components.length ? cfApi({ token: process.env.CLOUDFLARE_API_TOKEN, accountId: process.env.CLOUDFLARE_ACCOUNT_ID }) : null;
    const checkNames = async (c) => {
      const cfg = readJsonc(readFileSync(join(WORKERS, c, "wrangler.jsonc"), "utf8"));
      if (!cfg.ok) return [`wrangler.jsonc doesn't read (line ${cfg.line})`];
      return boundNameProblems({ config: cfg.value?.env?.[env] ?? {}, env, api });
    };
    // Read here, in this process, for a subject-pepper row; never in genv.
    const subjectPepper = process.env.POLYPHONY_SUBJECT_PEPPER;
    const r = await deployWorkers({ components, env, sha, guard, api, manifest, passphrase, subjectPepper, checkNames, stagingOnly, held });
    for (const l of r.lines) console.log(`workers: ${l}`);
    writeFileSync(resultFile, JSON.stringify({ deployed: r.deployed, skipped: r.skipped }));
    return 0;
  },
  "with-staging-totp"(argv) {
    const secret = deriveStagingTotpSecret(process.env.TF_STATE_PASSPHRASE);
    mask(secret);
    return runWith({ POLYPHONY_STAGING_TOTP_SECRET: secret }, argv);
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
  console.error("usage: cli.mjs summary|digest|may-promote|drift-enabled|workers|with-staging-totp|with-workers-dev ...");
  process.exit(2);
}
try {
  process.exit(await commands[cmd](rest));
} catch (e) {
  console.error(`deploy: ${e.message}`);
  process.exit(1);
}
