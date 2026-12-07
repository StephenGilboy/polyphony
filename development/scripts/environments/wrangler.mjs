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
import { existsSync, readdirSync, statSync } from "node:fs";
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
const workerDir = resolve(dirArg);
const workersDir = dirname(workerDir);
const edgeDir = dirname(workersDir);
if (basename(workersDir) !== "workers" || basename(edgeDir) !== "edge" || !existsSync(workerDir) || !statSync(workerDir).isDirectory()) {
  refuse(`${dirArg} is not a Worker directory (edge/workers/<component>)`);
}
const root = dirname(edgeDir);

// Wrangler follows .wrangler/deploy/config.json up from where it runs.
for (let d = workerDir; ; d = dirname(d)) {
  const redirect = join(d, ".wrangler", "deploy", "config.json");
  if (existsSync(redirect)) refuse(`${redirect} would redirect wrangler to an unchecked config`);
  if (dirname(d) === d) break;
}

const { findings } = checkTree(root);
if (findings.length > 0) {
  for (const f of findings) console.error(formatFinding(f));
  refuse("the environments check failed (findings above)");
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
