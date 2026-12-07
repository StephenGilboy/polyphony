#!/usr/bin/env node
// The wrangler guard (INFRA-0003; D-46, D-47): the one way any script runs
// wrangler against Cloudflare. In order, it refuses a redirected deploy
// config in or above the Worker's directory, runs the environments check
// over the whole tree, plans the call (lib/guard.mjs: exactly one --env
// staging|production, no overrides) and refuses .env*/.dev.vars* files
// Wrangler could read. Then it runs `pnpm exec wrangler` from edge/ with the
// checked config and provisioning off, and passes wrangler's exit code
// through. It never prints the process environment.
// Usage: wrangler.mjs <edge/workers/component> <wrangler args...>

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { planWranglerCall } from "./lib/guard.mjs";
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

const plan = planWranglerCall(wranglerArgs, process.env, { configPath: join(workerDir, "wrangler.jsonc") });
if (!plan.ok) refuse(plan.reason);

for (const d of [workerDir, edgeDir]) {
  for (const name of readdirSync(d)) {
    if (name.startsWith(".env") || name.startsWith(".dev.vars")) {
      refuse(`${join(d, name)} exists: Wrangler may read it for a ${plan.env} call; remove it`);
    }
  }
}

const run = spawnSync("pnpm", ["exec", "wrangler", ...plan.args], { cwd: edgeDir, stdio: "inherit" });
if (run.error) refuse(`could not run pnpm: ${run.error.code ?? run.error.message}`);
process.exit(run.status ?? 1);
