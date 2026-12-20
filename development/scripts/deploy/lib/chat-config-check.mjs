#!/usr/bin/env node
// OVT-0007: the pre-flight for the Owner's step that sets
// POLYPHONY_OVERTURE_CHAT. Read-only: it reads the variable from the staging,
// production and production-plan environments (production-plan's is the
// bootstrap's mirror of production's, D-373), judges each with the same
// overtureChatProblem the deploy runs at each job's start (config.mjs SHAPE),
// and prints every gap in one list: missing, unreadable, or which member is
// wrong. It never prints a value. Exit 0 when all three are sound, 1 when any
// gap, 2 on usage.
// Usage: chat-config-check.mjs [--repo <owner/name>]
import { execFileSync } from "node:child_process";
import { OVERTURE_CHAT_VAR, readOvertureChat } from "../../environments/lib/overture.mjs";

export const CHAT_CONFIG_ENVIRONMENTS = ["staging", "production", "production-plan"];

/**
 * Every gap across the environments' reads, one line each. reads: { env:
 * { status: "ok", value } | { status: "missing" } | { status: "unreadable" } }.
 * production-plan's value must also equal production's (the mirror).
 */
export function chatConfigGaps(reads) {
  const gaps = [];
  for (const env of CHAT_CONFIG_ENVIRONMENTS) {
    const r = reads[env];
    if (r?.status === "missing") gaps.push(`${env}: ${OVERTURE_CHAT_VAR} is not set${env === "production-plan" ? " (the bootstrap mirrors production's; run it after setting production's)" : ""}`);
    else if (r?.status !== "ok") gaps.push(`${env}: ${OVERTURE_CHAT_VAR} can't be read with this token (it needs read access to environment variables: run this with your own gh login); this is not the same as missing`);
    else {
      const read = readOvertureChat(r.value);
      if (!read.ok) for (const reason of read.reasons) gaps.push(`${env}: ${reason}`);
    }
  }
  const p = reads.production;
  const m = reads["production-plan"];
  if (p?.status === "ok" && m?.status === "ok" && p.value !== m.value) gaps.push(`production-plan: ${OVERTURE_CHAT_VAR} differs from production's; run the bootstrap to mirror it (D-373)`);
  return gaps;
}

/** One environment's read through gh api, never printing the value. */
function readVar(repo, env) {
  try {
    const out = execFileSync("gh", ["api", `repos/${repo}/environments/${env}/variables/${OVERTURE_CHAT_VAR}`, "--jq", ".value"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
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
    console.error("usage: chat-config-check.sh [--repo <owner/name>]");
    process.exit(2);
  }
  const reads = Object.fromEntries(CHAT_CONFIG_ENVIRONMENTS.map((env) => [env, readVar(repo, env)]));
  const gaps = chatConfigGaps(reads);
  if (gaps.length === 0) {
    console.log(`chat-config-check: ${OVERTURE_CHAT_VAR} is sound in ${CHAT_CONFIG_ENVIRONMENTS.join(", ")}`);
    process.exit(0);
  }
  console.log(`chat-config-check: ${gaps.length} gap(s):`);
  for (const g of gaps) console.log(`- ${g}`);
  process.exit(1);
}
