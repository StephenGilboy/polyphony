// Reads every Worker under <root>/edge/workers/ and runs the environment
// rules over them (INFRA-0003). The only file-reading part of the checker;
// shared by check-workers.mjs and the wrangler guard.
//
// checkTree(root) -> { workers: number, findings: [{ file, path, rule, message }] }

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { COMPONENT_RE } from "../../../../edge/packages/testkit/src/environments.ts";
import { readJsonc } from "./jsonc.mjs";
import { checkAll } from "./rules.mjs";

const WRANGLER_STATE = /(^|\/)\.wrangler(\/|$)/;

// Tracked .wrangler/ paths under edge/, when root is a git work tree's top.
function trackedWranglerState(root) {
  const top = spawnSync("git", ["-C", root, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (top.status !== 0 || realpathSync(top.stdout.trim()) !== realpathSync(root)) return { paths: [] };
  const ls = spawnSync("git", ["-C", root, "ls-files", "-z", "--", "edge"], { encoding: "utf8" });
  if (ls.status !== 0) return { error: "git ls-files failed" };
  return { paths: ls.stdout.split("\0").filter((p) => p && WRANGLER_STATE.test(p)) };
}

export function checkTree(root) {
  const findings = [];
  const add = (file, path, rule, message) => findings.push({ file, path, rule, message });

  const tracked = trackedWranglerState(root);
  if (tracked.error) add("edge", "", "wrangler-state", tracked.error);
  for (const p of tracked.paths ?? []) {
    add(p, "", "wrangler-state", `${p} is tracked: Wrangler's state, including a redirected deploy config, is never committed`);
  }

  const dir = join(root, "edge", "workers");
  if (!existsSync(dir)) return { workers: 0, findings };
  const workers = [];
  let count = 0;
  for (const entry of readdirSync(dir).sort()) {
    const wdir = join(dir, entry);
    if (!lstatSync(wdir).isDirectory()) continue;
    count++;
    const rel = `edge/workers/${entry}`;
    if (!COMPONENT_RE.test(entry)) {
      add(rel, "", "component-name", `${JSON.stringify(entry)} is not a component name (${COMPONENT_RE.source})`);
      continue;
    }
    for (const other of ["wrangler.toml", "wrangler.json"]) {
      if (existsSync(join(wdir, other))) {
        add(`${rel}/${other}`, "", "other-config-format", `${other} is refused: wrangler.jsonc is the only config, so there is one file to check`);
      }
    }
    if (existsSync(join(wdir, ".wrangler", "deploy"))) {
      add(`${rel}/.wrangler/deploy`, "", "wrangler-state", `${rel}/.wrangler/deploy exists: it can redirect a deploy to an unchecked config`);
    }
    const file = `${rel}/wrangler.jsonc`;
    if (!existsSync(join(wdir, "wrangler.jsonc"))) {
      add(file, "", "missing-config", `${rel} has no wrangler.jsonc`);
      continue;
    }
    let text;
    try {
      text = readFileSync(join(wdir, "wrangler.jsonc"), "utf8");
    } catch (e) {
      add(file, "", "unreadable-config", `cannot read: ${e.code ?? e.message}`);
      continue;
    }
    const parsed = readJsonc(text);
    if (!parsed.ok) {
      add(file, "", "unreadable-config", `line ${parsed.line}: ${parsed.error}`);
      continue;
    }
    workers.push({ file, component: entry, config: parsed.value });
  }
  findings.push(...checkAll(workers));
  return { workers: count, findings };
}

export function formatFinding(f) {
  return `${f.file}: ${f.path ? `${f.path}: ` : ""}[${f.rule}] ${f.message}`;
}
