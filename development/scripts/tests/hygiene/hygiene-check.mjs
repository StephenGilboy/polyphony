#!/usr/bin/env node
// Public-repo hygiene check (PLAT-0005, D-40, D-130): the parts of GitHub's guards
// that live in the repo, so they can't quietly be weakened later.
//   - .github/dependabot.yml: version 2, the four ecosystems weekly, every
//     tracked lockfile covered, a versioning strategy that moves exact
//     pins (VERSIONING), a cooldown of at least COOLDOWN_DAYS on every
//     entry (the check's own rule, so editing zizmor's config can't weaken
//     it), only allowlisted keys, and zizmor's dependabot audits;
//   - every workflow: triggers only from ALLOWED_TRIGGERS; jobs a pull
//     request reaches ask for no write permission, environment or secret;
//     no merge automation in any step;
//   - .github/CODEOWNERS: every tracked file under OWNED_DIRS (and the
//     GATE_FILES floor) has an owner, with a minimal pattern matcher; one
//     rule per line, no trailing comments; no second CODEOWNERS file;
//   - SECURITY.md: the private reporting link, its sections, no address.
// YAML is read only through the gate's strict reader
// (development/scripts/lib/workflow-policy.mjs --dump), which refuses
// anchors, flow mappings, tags and multiple documents.
// Every finding prints "<path>: <rule-id>: <detail>"; exit 1 on any.
//
// Usage: hygiene-check.mjs [--root <repo>] --zizmor <path-to-zizmor>

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const READER = resolve(HERE, "../../lib/workflow-policy.mjs");

// Triggers any workflow may use. pull_request runs get a read-only token and
// no secrets for Dependabot and fork PRs; push is to main only; dispatch and
// schedule serve INFRA-0004's deploy and drift jobs. A workflow that no pull
// request reaches (push to main, workflow_dispatch, schedule) may hold write
// permissions, environments and environment secrets: that is the allowed
// deploy shape. Never pull_request_target, workflow_run, issue_comment,
// issues or pull_request_review, which give a PR's run a write token or
// secrets. A new trigger goes in here, in its own reviewed change.
const ALLOWED_TRIGGERS = new Set(["pull_request", "push", "workflow_dispatch", "schedule"]);
const PUSH_KEYS = new Set(["branches", "paths"]);

const REQUIRED_ECOSYSTEMS = ["cargo", "npm", "rust-toolchain", "github-actions"];
// The versioning strategy that moves an exact pin to the new exact version.
// npm: increase. Cargo accepts only auto and lockfile-only (GitHub's own
// validation refused increase); lockfile-only would never touch a =x.y.z
// requirement, and auto raises it. The workspace suite re-checks that every
// pin is still exact on each update PR.
const VERSIONING = { cargo: "auto", npm: "increase" };
// Every lockfile name Dependabot's npm ecosystem reads (npm, pnpm, yarn, bun).
const LOCKFILES = {
  "Cargo.lock": "cargo",
  "pnpm-lock.yaml": "npm",
  "package-lock.json": "npm",
  "npm-shrinkwrap.json": "npm",
  "yarn.lock": "npm",
  "bun.lock": "npm",
  "bun.lockb": "npm",
};
// Days every entry waits before an update PR (D-40). default-days is
// required; any semver-*-days given must be at least this too.
const COOLDOWN_DAYS = 7;
const TOP_KEYS = new Set(["version", "updates"]);
const ENTRY_KEYS = new Set(["package-ecosystem", "directory", "directories", "schedule", "versioning-strategy", "cooldown", "commit-message", "groups"]);
const NESTED_KEYS = {
  schedule: new Set(["interval", "day", "time", "timezone"]),
  cooldown: new Set(["default-days", "semver-major-days", "semver-minor-days", "semver-patch-days"]),
  "commit-message": new Set(["prefix", "prefix-development", "include"]),
};
const GROUP_KEYS = new Set(["patterns", "exclude-patterns", "update-types", "dependency-type", "applies-to"]);

// Merge automation, matched in run: and uses: values only. A tripwire, not a
// guarantee (a script a step runs is not read): the backstops are "Allow
// auto-merge" off, "Actions can't approve PRs", read-only PR tokens, the
// main ruleset, and the workflow policy's ALLOWED_USES.
const MERGE_RUN = [
  [/\bgh\s+pr\s+merge\b/i, "gh pr merge"],
  // The repo's own merge script (PLAT-0004): a person's session runs it.
  [/\breview-and-merge\b/i, "the review-and-merge script"],
  [/\bgh\s+pr\s+review\b[^\n]*(--approve|\s-a\b)/i, "gh pr review --approve"],
  // A REST call to a pull request's reviews (create, or submit a pending
  // one at /reviews/<id>/events) anywhere in a run: that also says APPROVE.
  [/^(?=[\s\S]*\/pulls\/[^\s/]+\/reviews\b)(?=[\s\S]*\bapprove\b)/i, "an approving pull request review API call"],
  [/addPullRequestReview/i, "addPullRequestReview"],
  [/submitPullRequestReview/i, "submitPullRequestReview"],
  [/enablePullRequestAutoMerge/i, "enablePullRequestAutoMerge"],
  [/mergePullRequest/i, "mergePullRequest"],
  [/\/pulls\/[^\s/]+\/merge\b/i, "a pull request merge API call"],
  [/\bgh\s+api\b[^\n]*\/merges?(?=$|[\s"'?])/im, "a gh api merge call"],
  // FU-030: bodies and queries read from files, and hub.
  [/\/pulls\/[^\s/]+\/reviews\b[^\n]*--input\b/i, "a pull request review API call with its body from a file"],
  [/\bquery=@/i, "a GraphQL query read from a file"],
  [/\bhub\s+merge\b/i, "hub merge"],
  // INFRA-0004 (D-172): approving a deployment, or writing the settings that
  // decide who may. A tripwire over committed files only: an agent session's
  // own API call is stopped by its identity (D-172), not by this.
  [/pending_deployments\b/i, "a pending deployment review API call"],
  [/deployment_protection_rule\b/i, "a deployment protection rule review API call"],
  [/^(?=[\s\S]*\/environments\/[^\s/]+)(?=[\s\S]*(?:-X|--method|--request)(?:\s+|=)?["']?(?:PUT|POST|PATCH|DELETE)\b)/i, "an environment write API call"],
  [/^(?=[\s\S]*\/collaborators\/[^\s/]+)(?=[\s\S]*(?:-X|--method|--request)(?:\s+|=)?["']?(?:PUT|POST|PATCH|DELETE)\b)/i, "a collaborator write API call"],
];
const MERGE_USES = new Set(["dependabot/fetch-metadata", "actions/github-script"]);

const CODEOWNERS = ".github/CODEOWNERS";
// Every tracked file under these needs an owner; GATE_FILES is a floor that
// holds even if one of them is missing from the tree.
const OWNED_DIRS = [".github/", "development/scripts/"];
const SHADOW_CODEOWNERS = ["CODEOWNERS", "docs/CODEOWNERS"];
const GATE_FILES = [
  ".github/workflows/check.yml",
  ".github/CODEOWNERS",
  ".github/dependabot.yml",
  ".github/zizmor.yml",
  "development/scripts/check.sh",
  "development/scripts/lib/workflow-policy.mjs",
  "development/scripts/tests/hygiene/hygiene-check.mjs",
];
const SEGMENT = "[A-Za-z0-9._-]+";
const DIR_PATTERN = new RegExp(`^/(${SEGMENT}/)+$`);
const FILE_PATTERN = new RegExp(`^/(${SEGMENT}/)*${SEGMENT}$`);
const OWNER = /^@[A-Za-z0-9-]+(\/[A-Za-z0-9._-]+)?$/;

const SECURITY_SECTIONS = [
  "## Reporting a vulnerability",
  "## Scope",
  "## Out of scope",
  "## Good-faith testing",
  "## What to expect",
  "## For maintainers: a report that landed in public",
];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const asList = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const normDir = (d) => "/" + String(d).replace(/^\/+|\/+$/g, "");

// ---------------------------------------------------------------- pure core

// raw is the file's text: the reader gives every scalar as a string, so
// only the text tells version: 2 from version: "2".
export function dependabotFindings(doc, trackedFiles, raw) {
  const out = [];
  const f = (rule, detail) => out.push({ path: ".github/dependabot.yml", rule, detail });
  if (String(doc.version) !== "2") f("dependabot-version", `version is ${doc.version}, expected 2`);
  else if (typeof raw === "string" && !/^version:[ \t]+2[ \t]*(#.*)?$/m.test(raw)) f("dependabot-version", "version must be the number 2 (unquoted)");
  for (const k of Object.keys(doc)) if (!TOP_KEYS.has(k)) f("dependabot-key", `top-level key ${k} is not allowed`);
  const updates = Array.isArray(doc.updates) ? doc.updates : [];
  if (!Array.isArray(doc.updates)) f("dependabot-ecosystem", "updates must be a list");

  const covered = {};
  const weekly = new Set();
  updates.forEach((u, i) => {
    const at = `updates[${i}]`;
    if (!isObj(u)) return f("dependabot-key", `${at} must be a mapping`);
    const eco = String(u["package-ecosystem"]);
    for (const [k, v] of Object.entries(u)) {
      if (!ENTRY_KEYS.has(k)) {
        f("dependabot-key", `${at} (${eco}): key ${k} is not allowed`);
        continue;
      }
      if (NESTED_KEYS[k]) {
        if (!isObj(v)) f("dependabot-key", `${at} (${eco}): ${k} must be a mapping`);
        else for (const kk of Object.keys(v)) if (!NESTED_KEYS[k].has(kk)) f("dependabot-key", `${at} (${eco}): ${k}.${kk} is not allowed`);
      }
      if (k === "groups") {
        if (!isObj(v)) f("dependabot-key", `${at} (${eco}): groups must be a mapping`);
        else
          for (const [g, spec] of Object.entries(v)) {
            if (!isObj(spec)) f("dependabot-key", `${at} (${eco}): group ${g} must be a mapping`);
            else for (const kk of Object.keys(spec)) if (!GROUP_KEYS.has(kk)) f("dependabot-key", `${at} (${eco}): groups.${g}.${kk} is not allowed`);
          }
      }
    }
    const interval = isObj(u.schedule) ? u.schedule.interval : undefined;
    if (interval === "weekly") weekly.add(eco);
    else f("dependabot-ecosystem", `${at} (${eco}): schedule.interval is ${interval}, expected weekly`);
    if (Object.hasOwn(VERSIONING, eco) && u["versioning-strategy"] !== VERSIONING[eco]) {
      f("dependabot-versioning", `${at} (${eco}): versioning-strategy is ${u["versioning-strategy"]}, expected ${VERSIONING[eco]} (moves exact pins)`);
    }
    const cd = u.cooldown;
    if (!isObj(cd)) f("dependabot-cooldown", `${at} (${eco}): no cooldown; default-days must be at least ${COOLDOWN_DAYS}`);
    else {
      if (cd["default-days"] === undefined) f("dependabot-cooldown", `${at} (${eco}): cooldown.default-days is missing`);
      for (const [k, v] of Object.entries(cd)) {
        if (!/^(default|semver-(major|minor|patch))-days$/.test(k)) continue; // other keys: dependabot-key
        if (!/^\d+$/.test(String(v)) || Number(v) < COOLDOWN_DAYS) f("dependabot-cooldown", `${at} (${eco}): cooldown.${k} is ${v}, expected at least ${COOLDOWN_DAYS}`);
      }
    }
    covered[eco] ??= new Set();
    for (const d of [...asList(u.directory), ...asList(u.directories)]) covered[eco].add(normDir(d));
  });
  for (const eco of REQUIRED_ECOSYSTEMS) {
    if (!weekly.has(eco)) f("dependabot-ecosystem", `${eco} has no weekly update entry`);
  }
  for (const file of trackedFiles) {
    const name = file.split("/").pop();
    const eco = LOCKFILES[name];
    if (!eco) continue;
    const dir = normDir(file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "");
    if (!covered[eco]?.has(dir)) f("dependabot-lockfile", `${file} is tracked but ${dir} is not listed under ${eco}`);
  }
  return out;
}

function triggersOf(on) {
  if (typeof on === "string") return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((t) => [String(t), null]));
  if (isObj(on)) return on;
  return {};
}

function permissionsReadOnly(perms) {
  if (perms === undefined || perms === null) return true; // the repo's read-only default (checklist)
  if (perms === "read-all") return true;
  if (!isObj(perms)) return false;
  return Object.values(perms).every((v) => v === "read" || v === "none");
}

function strings(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (isObj(v)) Object.values(v).forEach((x) => strings(x, out));
  return out;
}

function usesSecrets(job) {
  if (job.secrets !== undefined) return "secrets: on the job";
  for (const s of strings(job)) {
    for (const m of s.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) if (/\bsecrets\b/.test(m[1])) return `an expression reads secrets (${m[0].slice(0, 60)})`;
  }
  const ifs = [job.if, ...asList(job.steps).map((s) => (isObj(s) ? s.if : undefined))];
  for (const c of ifs) if (typeof c === "string" && /\bsecrets\b/.test(c)) return "an if: reads secrets";
  return null;
}

function mergeUses(uses) {
  const u = String(uses);
  const low = u.toLowerCase();
  if (low.startsWith("./") || low.startsWith("../")) return "a local action (not scanned)";
  if (low.startsWith("docker://")) return "a docker:// action (not scanned)";
  const name = low.split("@")[0];
  const action = name.split("/").slice(0, 2).join("/");
  if (MERGE_USES.has(action)) return `${action} (can merge or approve)`;
  // The whole path before @, so a sub-path action (owner/repo/auto-merge) counts.
  if (/merge|approve/.test(name)) return `${name} (a merge or approve action)`;
  return null;
}

export function workflowFindings(doc, path) {
  const out = [];
  const f = (rule, detail) => out.push({ path, rule, detail });
  const triggers = triggersOf(doc.on);
  if (Object.keys(triggers).length === 0) f("workflow-trigger", "no triggers (on:)");
  for (const [t, cfg] of Object.entries(triggers)) {
    if (!ALLOWED_TRIGGERS.has(t)) {
      f("workflow-trigger", `trigger ${t} is not allowed`);
      continue;
    }
    if (t === "push") {
      if (!isObj(cfg)) {
        f("workflow-trigger", "push must be limited to branches: main");
        continue;
      }
      for (const k of Object.keys(cfg)) if (!PUSH_KEYS.has(k)) f("workflow-trigger", `push.${k} is not allowed`);
      const b = asList(cfg.branches);
      if (!(b.length === 1 && b[0] === "main")) f("workflow-trigger", `push branches must be exactly main, got ${JSON.stringify(cfg.branches)}`);
    }
  }
  const jobs = isObj(doc.jobs) ? doc.jobs : {};
  if (Object.hasOwn(triggers, "pull_request")) {
    if (!permissionsReadOnly(doc.permissions)) f("workflow-pr-permissions", `workflow permissions ${JSON.stringify(doc.permissions)} are broader than read`);
    for (const [id, job] of Object.entries(jobs)) {
      if (!isObj(job)) continue;
      if (!permissionsReadOnly(job.permissions)) f("workflow-pr-permissions", `jobs.${id}.permissions ${JSON.stringify(job.permissions)} are broader than read`);
      if (job.environment !== undefined) f("workflow-pr-environment", `jobs.${id} uses environment ${JSON.stringify(job.environment)}`);
      const s = usesSecrets(job);
      if (s) f("workflow-pr-secrets", `jobs.${id}: ${s}`);
    }
    for (const s of strings({ env: doc.env, defaults: doc.defaults })) {
      if (/\bsecrets\b/.test(s)) f("workflow-pr-secrets", "workflow-level env: or defaults: reads secrets");
    }
  }
  for (const [id, job] of Object.entries(jobs)) {
    if (!isObj(job)) continue;
    if (job.uses !== undefined) {
      const why = mergeUses(job.uses);
      if (why) f("workflow-merge-automation", `jobs.${id}.uses: ${why}`);
    }
    asList(job.steps).forEach((step, k) => {
      if (!isObj(step)) return;
      if (step.uses !== undefined) {
        const why = mergeUses(step.uses);
        if (why) f("workflow-merge-automation", `jobs.${id}.steps[${k}].uses: ${why}`);
      }
      if (typeof step.run === "string") {
        // FU-030: a line continuation can't split a command past the tripwire.
        const run = step.run.replace(/\\\r?\n[ \t]*/g, " ");
        for (const [re, what] of MERGE_RUN) if (re.test(run)) f("workflow-merge-automation", `jobs.${id}.steps[${k}].run: ${what}`);
      }
    });
  }
  return out;
}

// tracked is run()'s git ls-files list; every file in it under OWNED_DIRS,
// plus GATE_FILES, must have an owner.
export function codeownersFindings(text, shadows, tracked = []) {
  const out = [];
  const f = (rule, detail, path = CODEOWNERS) => out.push({ path, rule, detail });
  for (const s of shadows) f("codeowners-shadow", "a second CODEOWNERS file; keep only .github/CODEOWNERS", s);
  if (text === null) {
    f("codeowners-coverage", "missing; the gate's own files need an owner");
    return out;
  }
  const rules = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    // How GitHub reads a # after a rule (inline comment, escaped \#, mid-
    // token) is not modelled here; a comment goes on its own line, so the
    // check and GitHub can't read a line differently.
    if (line.includes("#")) {
      f("codeowners-pattern", `line ${i + 1}: a trailing comment; put comments on their own line`);
      return;
    }
    const [pattern, ...owners] = line.split(/\s+/);
    if (!DIR_PATTERN.test(pattern) && !FILE_PATTERN.test(pattern)) {
      f("codeowners-pattern", `line ${i + 1}: ${pattern} is not an absolute /dir/ or /path/file (globs and relative patterns are not supported)`);
      return;
    }
    const bad = owners.filter((o) => !OWNER.test(o));
    if (bad.length) {
      f("codeowners-pattern", `line ${i + 1}: owner ${bad.join(" ")} is not @name or @org/team`);
      return;
    }
    rules.push({ pattern, owners, n: i + 1 });
  });
  const files = new Set([...GATE_FILES, ...tracked.filter((p) => OWNED_DIRS.some((d) => p.startsWith(d)))]);
  for (const file of [...files].sort()) {
    let last = null;
    for (const r of rules) {
      const p = r.pattern.slice(1);
      const hit = r.pattern.endsWith("/") ? file.startsWith(p) : file === p || file.startsWith(p + "/");
      if (hit) last = r;
    }
    if (!last) f("codeowners-coverage", `${file} matches no rule`);
    else if (last.owners.length === 0) f("codeowners-coverage", `${file}: the last matching rule (line ${last.n}) names no owner`);
  }
  return out;
}

export function securityMdFindings(text) {
  const out = [];
  const f = (detail) => out.push({ path: "SECURITY.md", rule: "security-md", detail });
  if (text === null) {
    f("missing at the repo root");
    return out;
  }
  const lines = new Set(text.split("\n").map((l) => l.trimEnd()));
  if (!text.includes("/security/advisories/new")) f("no link to private vulnerability reporting (/security/advisories/new)");
  for (const h of SECURITY_SECTIONS) if (!lines.has(h)) f(`no "${h}" section`);
  if (!/\bno bounty\b/i.test(text)) f('does not say there is no bounty');
  if (EMAIL.test(text)) f("contains an email address");
  return out;
}

// ---------------------------------------------------------------- shell

function readYamlViaGate(file) {
  const r = spawnSync(process.execPath, [READER, "--dump", file], { encoding: "utf8" });
  if (r.status !== 0) return { error: (r.stderr || r.stdout || "unreadable").trim() };
  return { doc: JSON.parse(r.stdout) };
}

function readText(file) {
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

function run(root, zizmor) {
  const findings = [];
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);

  const dep = join(root, ".github/dependabot.yml");
  if (!existsSync(dep)) {
    findings.push({ path: ".github/dependabot.yml", rule: "dependabot-parse", detail: "missing" });
  } else {
    const r = readYamlViaGate(dep);
    if (r.error) findings.push({ path: ".github/dependabot.yml", rule: "dependabot-parse", detail: r.error });
    else {
      findings.push(...dependabotFindings(r.doc, tracked, readText(dep)));
      const z = spawnSync(zizmor ?? "", ["--offline", "--no-ignores", "--strict-collection", "--min-severity", "low", "--config", ".github/zizmor.yml", ".github/dependabot.yml"], {
        cwd: root,
        encoding: "utf8",
      });
      if (z.error || z.status !== 0) {
        const ids = [...new Set([...(z.stdout ?? "").matchAll(/^\w+\[([a-z0-9-]+)\]/gm)].map((m) => m[1]))];
        const detail = z.error ? `zizmor did not run (${z.error.code ?? z.error.message})` : `zizmor findings: ${ids.join(", ") || "exit " + z.status}`;
        findings.push({ path: ".github/dependabot.yml", rule: "dependabot-zizmor", detail });
        if (!z.error) process.stderr.write(z.stdout);
      }
    }
  }

  for (const wf of tracked.filter((p) => /^\.github\/workflows\/[^/]+$/.test(p))) {
    const r = readYamlViaGate(join(root, wf));
    if (r.error) findings.push({ path: wf, rule: "workflow-parse", detail: r.error });
    else findings.push(...workflowFindings(r.doc, wf));
  }

  const shadows = SHADOW_CODEOWNERS.filter((p) => existsSync(join(root, p)));
  findings.push(...codeownersFindings(readText(join(root, CODEOWNERS)), shadows, tracked));
  findings.push(...securityMdFindings(readText(join(root, "SECURITY.md"))));
  return findings;
}

function main(argv) {
  let root = resolve(HERE, "../../../..");
  let zizmor = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--root") root = resolve(argv[++i]);
    else if (argv[i] === "--zizmor") zizmor = argv[++i];
    else {
      console.error(`unknown argument: ${argv[i]}`);
      return 2;
    }
  }
  if (!zizmor) {
    console.error("--zizmor <path> is required (the gate's pinned binary)");
    return 2;
  }
  const findings = run(root, zizmor);
  for (const x of findings) console.error(`${x.path}: ${x.rule}: ${x.detail}`);
  return findings.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exit(main(process.argv.slice(2)));
