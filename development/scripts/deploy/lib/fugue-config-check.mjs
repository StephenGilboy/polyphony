#!/usr/bin/env node
// FUG-0011 PR 3: the pre-flight for the Owner's step that sets
// POLYPHONY_FUGUE_CONFIG. Read-only: for staging, production and
// production-plan (production-plan's variables are the bootstrap's mirror of
// production's, D-373) it reads the variable and every source the deploy
// composes into Fugue's config, composes it exactly as the deploy does and
// judges it with the same readFugueConfig (Fugue's own config loader, with
// owner.subject from POLYPHONY_OWNER_SUBJECT_ID), and prints every gap in one
// list: a variable missing or unreadable, each member Fugue refuses, each
// composed source missing. It never prints a value. Exit 0 when all three
// are sound, 1 on any gap, 2 on usage.
// Usage: fugue-config-check.mjs [--repo <owner/name>]
import { execFileSync } from "node:child_process";
import { FUGUE_CONFIG_VAR, FUGUE_SOURCES, readFugueConfig } from "../../environments/lib/fugue.mjs";

export const FUGUE_CONFIG_ENVIRONMENTS = ["staging", "production", "production-plan"];
/** Every variable the check reads in each environment. */
export const FUGUE_CHECK_VARS = Object.freeze([FUGUE_CONFIG_VAR, ...Object.values(FUGUE_SOURCES)]);

const UNREADABLE = "can't be read with this token (it needs read access to environment variables: run this with your own gh login); this is not the same as missing";

/**
 * Every gap across the environments' reads, one line each. reads: { env: {
 * NAME: { status: "ok", value } | { status: "missing" } | { status: "unreadable" } } }.
 * production-plan's POLYPHONY_FUGUE_CONFIG must also equal production's (the mirror).
 */
export function fugueConfigGaps(reads) {
  const gaps = [];
  for (const env of FUGUE_CONFIG_ENVIRONMENTS) {
    const r = reads[env] ?? {};
    const unreadable = FUGUE_CHECK_VARS.filter((n) => r[n]?.status !== "ok" && r[n]?.status !== "missing");
    const mirror = (n) => (n === FUGUE_CONFIG_VAR && env === "production-plan" ? " (the bootstrap mirrors production's; run it after setting production's)" : "");
    if (unreadable.length) {
      // The config can't be judged without every input: name what can't be read, and what is missing.
      for (const n of unreadable) gaps.push(`${env}: ${n} ${UNREADABLE}`);
      for (const n of FUGUE_CHECK_VARS.filter((x) => r[x]?.status === "missing")) gaps.push(`${env}: ${n} is not set${mirror(n)}`);
      continue;
    }
    const value = (n) => (r[n]?.status === "ok" ? r[n].value : undefined);
    const read = readFugueConfig(value(FUGUE_CONFIG_VAR), Object.fromEntries(Object.entries(FUGUE_SOURCES).map(([k, n]) => [k, value(n)])));
    if (!read.ok) for (const g of read.reasons) gaps.push(`${env}: ${g}${g.startsWith(`${FUGUE_CONFIG_VAR} is not set`) ? mirror(FUGUE_CONFIG_VAR) : ""}`);
  }
  const p = reads.production?.[FUGUE_CONFIG_VAR];
  const m = reads["production-plan"]?.[FUGUE_CONFIG_VAR];
  if (p?.status === "ok" && m?.status === "ok" && p.value !== m.value) gaps.push(`production-plan: ${FUGUE_CONFIG_VAR} differs from production's; run the bootstrap to mirror it (D-373)`);
  return gaps;
}

/** One variable's read through gh api, never printing the value. */
function readVar(repo, env, name) {
  try {
    const out = execFileSync("gh", ["api", `repos/${repo}/environments/${env}/variables/${name}`, "--jq", ".value"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { status: "ok", value: out.replace(/\n$/, "") };
  } catch (e) {
    return /HTTP 404/.test(String(e.stderr ?? "")) ? { status: "missing" } : { status: "unreadable" };
  }
}

function repoFromGit() {
  const url = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim();
  const m = url.match(/github\.com[:/]([^/]+\/[^/.]+?)(\.git)?$/) ?? url.match(/\/git\/([^/]+\/[^/]+?)(\.git)?$/);
  return m?.[1];
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let repo;
  if (args.length === 2 && args[0] === "--repo") repo = args[1];
  else if (args.length === 0) repo = process.env.GITHUB_REPOSITORY || repoFromGit();
  if (!repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    console.error("usage: fugue-config-check.sh [--repo <owner/name>]");
    process.exit(2);
  }
  const reads = Object.fromEntries(FUGUE_CONFIG_ENVIRONMENTS.map((env) => [env, Object.fromEntries(FUGUE_CHECK_VARS.map((n) => [n, readVar(repo, env, n)]))]));
  const gaps = fugueConfigGaps(reads);
  if (gaps.length === 0) {
    console.log(`fugue-config-check: ${FUGUE_CONFIG_VAR} and its sources are sound in ${FUGUE_CONFIG_ENVIRONMENTS.join(", ")}`);
    process.exit(0);
  }
  console.log(`fugue-config-check: ${gaps.length} gap(s):`);
  for (const g of gaps) console.log(`- ${g}`);
  process.exit(1);
}
