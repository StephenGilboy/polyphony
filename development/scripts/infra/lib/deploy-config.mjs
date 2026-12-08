#!/usr/bin/env node
// OpenTofu's host variables from the deploy config (PLAT-0006, D-104): the
// staging root's TF_VAR_host and TF_VAR_production_host and the production
// root's TF_VAR_host come only from POLYPHONY_<ENV>_HOST, never from
// terraform.tfvars or a TF_VAR_* already in the environment. The hosts are
// checked by INFRA-0003's readDeployConfig, the one validator the Workers'
// deploy uses too; only its problems that name a host variable count here,
// since the production-plan and drift jobs hold the hosts but not the
// Owner's identity (which the Workers' deploy checks). Refusals name
// variables, never values.
//
// Usage: deploy-config.mjs <staging|production|shared>
//   prints NAME=value lines (DNS names only) for infra_deploy_hosts; on a
//   refusal prints the reason on stderr and exits 1.
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { HOST_VARS, readDeployConfig, readHosts } from "../../../../edge/packages/testkit/src/environments.ts";

export const TOFU_HOST_VARS = Object.freeze(["TF_VAR_host", "TF_VAR_production_host"]);
const ROOTS = ["staging", "production", "shared"];
const HOST_NAMES = Object.values(HOST_VARS).flatMap((v) => [v.host, v.zone]);
const PREFIX = /^deploy config \(D-104\): /;

/** The TF_VAR_* host variables for a root, or a refusal naming variables. */
export function tofuHostVars(root, env) {
  if (!ROOTS.includes(root)) return { ok: false, reason: `unknown root: ${root}` };
  const preset = TOFU_HOST_VARS.filter((n) => env[n] !== undefined);
  if (preset.length > 0) {
    return { ok: false, reason: `refusing to run: ${preset.join(", ")} is set; the hosts come only from the deploy config (${HOST_VARS.staging.host}, ${HOST_VARS.production.host})` };
  }
  if (root === "shared") return { ok: true, vars: {} };
  const full = readDeployConfig(env);
  if (!full.ok) {
    const problems = full.reason.replace(PREFIX, "").split("; ").filter((p) => HOST_NAMES.some((n) => p.includes(n)));
    if (problems.length > 0) return { ok: false, reason: `refusing to run: deploy config (D-104): ${problems.join("; ")}` };
  }
  // Every host problem readDeployConfig knows is ruled out above, so the
  // shape check alone now reads them.
  const hosts = readHosts(env);
  if (!hosts.ok) return { ok: false, reason: `refusing to run: ${hosts.reason}` };
  if (root === "staging") return { ok: true, vars: { TF_VAR_host: hosts.value.staging.host, TF_VAR_production_host: hosts.value.production.host } };
  return { ok: true, vars: { TF_VAR_host: hosts.value.production.host } };
}

function main(argv) {
  if (argv.length !== 1) {
    console.error("usage: deploy-config.mjs <staging|production|shared>");
    return 2;
  }
  const r = tofuHostVars(argv[0], process.env);
  if (!r.ok) {
    console.error(r.reason);
    return 1;
  }
  for (const [n, v] of Object.entries(r.vars)) console.log(`${n}=${v}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exit(main(process.argv.slice(2)));
