#!/usr/bin/env node
// The wrangler guard (INFRA-0003; D-46, D-47): the one way any script runs
// wrangler against Cloudflare. In order, it refuses a redirected deploy
// config in or above the Worker's directory, runs the environments check
// over the whole tree, plans the call (lib/guard.mjs: exactly one --env
// staging|production, no overrides, a complete deploy config in the process
// environment, D-104) and refuses .env*/.dev.vars* files Wrangler could read.
// Then it writes the config for that env (the checked file with only that
// env, its routes on the configured host and zone) beside wrangler.jsonc,
// runs `pnpm exec wrangler` from edge/ with it and provisioning off, removes
// it, and passes wrangler's exit code through. It never prints the process
// environment or a deploy config value.
// Only an upload is given the private settings (PLAT-0025, D-428). Wrangler's
// text about an upload, or about a command that stores secrets, is never
// printed: the guard says what happened in its own words (lib/guard.mjs).
// Usage: wrangler.mjs <edge/workers/component> <wrangler args...>

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { PRIVATE_CONFIG, bindingLines, failureLines, planWranglerCall, successLines } from "./lib/guard.mjs";
import { readJsonc } from "./lib/jsonc.mjs";
import { deployConfigFor, standInConfig } from "./lib/rules.mjs";
import { checkTree, formatFinding } from "./lib/tree.mjs";

function refuse(reason) {
  console.error(`wrangler guard: refused: ${reason}`);
  process.exit(1);
}

const [dirArg, ...wranglerArgs] = process.argv.slice(2);
if (!dirArg) {
  console.error("usage: wrangler.mjs <edge/workers/component> <wrangler args...>");
  process.exit(2);
}
const given = resolve(dirArg);
const workersDir = dirname(given);
const edgeDir = dirname(workersDir);
if (basename(workersDir) !== "workers" || basename(edgeDir) !== "edge" || !existsSync(given)) {
  refuse(`${dirArg} is not a Worker directory (edge/workers/<component>)`);
}
// The Worker directory itself must be a real directory, not a symlink: the
// check skips nothing it deploys and deploys nothing it skipped.
if (!lstatSync(given).isDirectory()) {
  refuse(`${dirArg} is not a real directory (a symlink or a file): only a checked Worker directory is deployed`);
}
const workerDir = realpathSync(given);
const root = dirname(edgeDir);

// Wrangler follows .wrangler/deploy/config.json up from where it runs.
for (let d = workerDir; ; d = dirname(d)) {
  const redirect = join(d, ".wrangler", "deploy", "config.json");
  if (existsSync(redirect)) refuse(`${redirect} would redirect wrangler to an unchecked config`);
  if (dirname(d) === d) break;
}

const { findings, dirs } = checkTree(root);
if (findings.length > 0) {
  for (const f of findings) console.error(formatFinding(f));
  refuse("the environments check failed (findings above)");
}
if (!dirs.includes(workerDir)) {
  refuse(`${dirArg} is not a real directory the environments check checked`);
}

const plan = planWranglerCall(wranglerArgs, process.env, { workerDir });
if (!plan.ok) refuse(plan.reason);

for (const d of [workerDir, edgeDir]) {
  for (const name of readdirSync(d)) {
    if (name.startsWith(".env") || name.startsWith(".dev.vars")) {
      refuse(`${join(d, name)} exists: Wrangler may read it for a ${plan.env} call; remove it`);
    }
  }
}

// The checked file, read again and filled for this env only (D-104).
const parsed = readJsonc(readFileSync(join(workerDir, "wrangler.jsonc"), "utf8"));
if (!parsed.ok) refuse(`wrangler.jsonc: line ${parsed.line}: ${parsed.error}`);
const generated = deployConfigFor(basename(workerDir), plan.env, parsed.value, plan.hosts, {
  access: plan.access,
  ownerSubjectId: plan.ownerSubjectId,
  lifetimes: plan.lifetimes,
  signInLimits: plan.signInLimits,
  grantLimit: plan.grantLimit,
  pageLimit: plan.pageLimit,
  healthPolicy: plan.healthPolicy,
  oauthLimit: plan.oauthLimit,
  tonicFrame: plan.tonicFrame,
  serverName: plan.serverName,
  siteName: plan.siteName,
  ownerDisplayName: plan.ownerDisplayName,
  overtureSite: plan.overtureSite,
  turnstileSitekey: plan.turnstileSitekey,
  // OVT-0007 PR 3: the chat's config and production's chat sitekey (PR 2 planned them; nothing filled them until the chat was wired).
  overtureChat: plan.overtureChat,
  overtureTurnstileSitekey: plan.overtureTurnstileSitekey,
  liveComponents: plan.liveComponents,
  contentLicence: plan.contentLicence,
  licenceHolder: plan.licenceHolder,
  // FUG-0011 PR 3: Fugue's config and the licence's request pointer it composes in.
  licenceRequestPointer: plan.licenceRequestPointer,
  fugueConfig: plan.fugueConfig,
  storage: plan.storage,
  // OPS-0005: what a data Worker seals its copy with, and what the backup Worker checks it with.
  backupRecipients: plan.backupRecipients,
  backupVerifyingKeys: plan.backupVerifyingKeys,
  commit: plan.commit,
});
if (!generated.ok) refuse(generated.reason);

// Only an upload is given the filled config. Every other command gets one with
// stand-ins, and no call has a private setting in its environment (D-428).
const standIn = standInConfig(plan.env, parsed.value, generated.value);
const childEnv = { ...process.env };
for (const name of PRIVATE_CONFIG) delete childEnv[name];
// Set last, so the job's environment can't raise it or have the text written to disk.
const quietEnv = { ...childEnv, WRANGLER_LOG: "error", WRANGLER_WRITE_LOGS: "false" };

/** Runs wrangler with this config, written beside wrangler.jsonc and removed after. */
function wrangler(config, args, options) {
  try {
    // wx: never overwrite one that is already there (a running or interrupted
    // deploy, or a planted file); the caller removes it after checking it.
    writeFileSync(plan.configPath, `${JSON.stringify(config, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  } catch (e) {
    refuse(`cannot write ${plan.configPath} (${e.code ?? e.message}): if one is left from an interrupted run, check and remove it`);
  }
  let run;
  try {
    run = spawnSync("pnpm", ["exec", "wrangler", ...args], { cwd: edgeDir, ...options });
  } finally {
    unlinkSync(plan.configPath);
  }
  if (run.error) refuse(`could not run pnpm: ${run.error.code ?? "unknown error"}`);
  return run;
}

if (plan.holds === undefined) {
  const run = wrangler(standIn, plan.args, { env: plan.args.includes("--dry-run") ? quietEnv : childEnv, stdio: "inherit" });
  process.exit(run.status ?? 1);
}

// A held command: its text is read for a listed cause and never printed. No
// size limit on it, since going over one would end a deploy half-way.
const upload = plan.holds === "upload";
const run = wrangler(upload ? generated.value : standIn, plan.args, { env: quietEnv, stdio: [upload ? "ignore" : "inherit", "pipe", "pipe"], encoding: "utf8", maxBuffer: Infinity });
const said = { holds: plan.holds, command: plan.command, worker: generated.value.env[plan.env].name };
if (run.status === 0) {
  for (const line of successLines({ ...said, bindings: bindingLines(generated.value, plan.env) })) console.log(`wrangler guard: ${line}`);
  process.exit(0);
}
// The same Worker's dry run, with stand-ins, shows a build error in full.
const bundles = upload ? wrangler(standIn, [...plan.args, "--dry-run"], { env: quietEnv, stdio: ["ignore", "inherit", "inherit"] }).status === 0 : undefined;
for (const line of failureLines({ ...said, status: run.status, text: `${run.stdout}\n${run.stderr}`, bundles })) console.error(`wrangler guard: ${line}`);
process.exit(run.status ?? 1);
