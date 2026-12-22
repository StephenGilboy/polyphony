// Reads every Worker under <root>/edge/workers/ and runs the environment
// rules over them (INFRA-0003). The only file-reading part of the checker;
// shared by check-workers.mjs and the wrangler guard.
//
// checkTree(root) -> { workers: number, dirs: [realpath], findings: [{ file, path, rule, message }] }
// dirs lists the real directories it checked, so the guard deploys only one
// of them. Anything under edge/workers/ that isn't a real directory (a
// symlink, a file) is a finding: it would be skipped here but could still be
// handed to the guard or followed by Wrangler.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { COMPONENT_RE } from "../../../../edge/packages/testkit/src/environments.ts";
import { readJsonc } from "./jsonc.mjs";
import { assetsDirectoryInside, checkAll } from "./rules.mjs";

const WRANGLER_STATE = /(^|\/)\.wrangler(\/|$)/;
// The guard's generated per-env config (it holds the deploy's real hosts).
const GENERATED_CONFIG = /(^|\/)wrangler\.deploy\.[^/]*\.json$/;

// Tracked .wrangler/ paths under edge/, when root is a git work tree's top.
function trackedWranglerState(root) {
  const top = spawnSync("git", ["-C", root, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (top.status !== 0 || realpathSync(top.stdout.trim()) !== realpathSync(root)) return { paths: [] };
  const ls = spawnSync("git", ["-C", root, "ls-files", "-z", "--", "edge"], { encoding: "utf8" });
  if (ls.status !== 0) return { error: "git ls-files failed" };
  const all = ls.stdout.split("\0").filter((p) => p);
  return { paths: all.filter((p) => WRANGLER_STATE.test(p)), generated: all.filter((p) => GENERATED_CONFIG.test(p)) };
}

// The deploy's list of Workers kept off production (FU-330): a production
// level may leave out a service binding to one of them (REP-0007).
const STAGING_ONLY = "development/scripts/deploy/staging-only.json";

/** The components on staging-only.json: none when the file is absent (a tree with no deploy lists), an error when it doesn't read. */
function stagingOnlyList(root) {
  const file = join(root, STAGING_ONLY);
  if (!existsSync(file)) return { names: [] };
  try {
    const names = JSON.parse(readFileSync(file, "utf8"))?.workers;
    if (Array.isArray(names) && names.every((n) => typeof n === "string" && COMPONENT_RE.test(n))) return { names };
  } catch {
    // reported below
  }
  return { error: `${STAGING_ONLY} must hold {"workers": [<component>, ...]}` };
}

export function checkTree(root) {
  const findings = [];
  const add = (file, path, rule, message) => findings.push({ file, path, rule, message });

  const tracked = trackedWranglerState(root);
  if (tracked.error) add("edge", "", "wrangler-state", tracked.error);
  for (const p of tracked.paths ?? []) {
    add(p, "", "wrangler-state", `${p} is tracked: Wrangler's state, including a redirected deploy config, is never committed`);
  }
  for (const p of tracked.generated ?? []) {
    add(p, "", "generated-config", `${p} is tracked: the guard's generated config holds a deploy's hosts and is never committed (D-104)`);
  }

  const dir = join(root, "edge", "workers");
  if (!existsSync(dir)) return { workers: 0, dirs: [], findings };
  const workers = [];
  const dirs = [];
  let count = 0;
  for (const entry of readdirSync(dir).sort()) {
    const wdir = join(dir, entry);
    const rel = `edge/workers/${entry}`;
    const st = lstatSync(wdir);
    if (!st.isDirectory()) {
      const what = st.isSymbolicLink() ? "a symlink" : "not a directory";
      add(rel, "", "not-a-directory", `${rel} is ${what}: only real Worker directories may sit under edge/workers/, so the check and the deploy see the same files`);
      continue;
    }
    count++;
    dirs.push(realpathSync(wdir));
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
    for (const f of assetsFolderFindings(wdir, rel, parsed.value)) add(file, f.path, f.rule, f.message);
    workers.push({ file, component: entry, config: parsed.value });
  }
  const stagingOnly = stagingOnlyList(root);
  if (stagingOnly.error) add(STAGING_ONLY, "", "staging-only-list", stagingOnly.error);
  findings.push(...checkAll(workers, stagingOnly.names ?? []));
  return { workers: count, dirs, findings };
}

// Cloudflare's own files that would add headers or routes beside the Worker's
// (OVT-0001): refused anywhere in an assets folder, so headers come only from
// the Worker's one module (D-86).
const ASSETS_CONTROL_FILES = new Set(["_headers", "_redirects"]);

/** Each level's assets folder must be a real folder inside the Worker's, holding no _headers or _redirects. */
function assetsFolderFindings(wdir, rel, config) {
  const out = [];
  const levels = [["", config], ...Object.entries(config?.env ?? {}).map(([e, l]) => [`env.${e}.`, l])];
  const seen = new Set();
  for (const [prefix, level] of levels) {
    const inside = assetsDirectoryInside(level?.assets?.directory);
    if (inside === null || seen.has(inside)) continue; // the rules report a bad path
    seen.add(inside);
    const path = `${prefix}assets.directory`;
    const dir = join(wdir, inside);
    if (!existsSync(dir) || lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) {
      out.push({ path, rule: "assets-directory", message: `${rel}/${inside} is not a folder in ${rel} (missing, a symlink, or a file)` });
      continue;
    }
    const real = realpathSync(dir);
    if (!real.startsWith(realpathSync(wdir) + sep)) {
      out.push({ path, rule: "assets-directory", message: `${rel}/${inside} resolves outside ${rel}` });
      continue;
    }
    const walk = (d, shown) => {
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        const st = lstatSync(p);
        if (st.isSymbolicLink()) out.push({ path, rule: "assets-file", message: `${shown}/${e} is a symlink: an assets folder holds only real files` });
        else if (st.isDirectory()) walk(p, `${shown}/${e}`);
        else if (ASSETS_CONTROL_FILES.has(e)) out.push({ path, rule: "assets-file", message: `${shown}/${e} is refused: headers and routes come only from the Worker (D-86)` });
      }
    };
    walk(dir, `${rel}/${inside}`);
  }
  return out;
}

export function formatFinding(f) {
  return `${f.file}: ${f.path ? `${f.path}: ` : ""}[${f.rule}] ${f.message}`;
}
