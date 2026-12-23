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
// Usage: wrangler.mjs <edge/workers/component> <wrangler args...>

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { planWranglerCall } from "./lib/guard.mjs";
import { readJsonc } from "./lib/jsonc.mjs";
import { deployConfigFor } from "./lib/rules.mjs";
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
try {
  // wx: never overwrite one that is already there (a running or interrupted
  // deploy, or a planted file); the caller removes it after checking it.
  writeFileSync(plan.configPath, `${JSON.stringify(generated.value, null, 2)}\n`, { flag: "wx", mode: 0o600 });
} catch (e) {
  refuse(`cannot write ${plan.configPath} (${e.code ?? e.message}): if one is left from an interrupted run, check and remove it`);
}
let run;
try {
  run = spawnSync("pnpm", ["exec", "wrangler", ...plan.args], { cwd: edgeDir, stdio: "inherit" });
} finally {
  unlinkSync(plan.configPath);
}
if (run.error) refuse(`could not run pnpm: ${run.error.code ?? run.error.message}`);
process.exit(run.status ?? 1);
