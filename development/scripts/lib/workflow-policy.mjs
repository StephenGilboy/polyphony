#!/usr/bin/env node
// Workflow policy: the allowlists zizmor can't express (PLAT-0002, D-15).
// zizmor audits pins, permissions, injection and images; this check adds:
//   - triggers only from ALLOWED_TRIGGERS,
//   - runs-on only a plain scalar from ALLOWED_RUNNERS,
//   - every uses: one of ALLOWED_USES, at its exact reviewed full SHA,
//   - no local (./), docker:// or reusable-workflow (jobs.<id>.uses) actions,
//     no job containers or services, no Docker action.yml,
//   - no "${{" anywhere in a run: value (contexts go through env:),
//   - permissions, at the top and on any job, only as a mapping of read/none
//     (zizmor 1.33.1 at default settings let a top-level write-all through),
//   - the deploy shape (INFRA-0004, D-47, D-126, D-250, D-317): environments
//     only in deploy.yml, drift.yml, live-nightly.yml and state-rotate.yml,
//     only by the names listed in DEPLOY_WORKFLOWS (live-nightly.yml:
//     staging-live only; state-rotate.yml: staging only); deploy.yml only on
//     push to main (and workflow_dispatch), drift.yml and live-nightly.yml
//     only on schedule (and workflow_dispatch), state-rotate.yml only on
//     workflow_dispatch, in staging's deploy concurrency group, never
//     cancelling; every job there runs on main only
//     and its run: lines only call the deploy, hook and drift scripts, with no
//     shell:, working-directory:, defaults: or interpreter-startup env names
//     (BASH_ENV, NODE_OPTIONS, PATH, LD_*, ...) there; secrets
//     are read only in a job with an environment, never inherited; the
//     production job has its own concurrency group that never cancels; and
//     no workflow names wrangler (it runs only through the guard); and a
//     deploy workflow reads vars only as vars.NAME with a public name (D-428),
//   - the screen-reader shape (ACC-0003, D-126, D-128): schedule only in
//     drift.yml or a workflow whose only trigger is schedule (GitHub runs
//     those on main only); macos-26 and windows-2025 only in
//     screen-readers.yml (pull_request with paths: only) and
//     screen-readers-nightly.yml (schedule only), or either parked (D-129)
//     with workflow_dispatch alone and no inputs, whose run: lines only call
//     the testkit's screen-readers.sh (and, in the nightly, its issues.mjs),
//     with bash as the only shell and no interpreter-startup env names, and
//     whose reader jobs are the same in both files apart from if:;
//     actions/upload-artifact anywhere but a job with an environment; and
//     issues: write only on a job of a schedule-only workflow, with no
//     environment and nothing else above read, whose if: is exactly
//     MAIN_SCHEDULE, alone or after "always() && ".
//   - the full-run shape (PLAT-0018, D-363): check.yml alone may add schedule
//     and workflow_dispatch (no inputs) to pull_request and push, and then
//     names no secret, no environment and nothing above read; actions: write
//     only on deploy.yml's full-check job (environment production-gate, main
//     only, nothing else above read, run: require-full-check.sh alone); in
//     any workflow, production-gate only on a job named full-check, and
//     production only on a job whose needs: name full-check.
//   - the a11y nightly (OVT-0007): a11y-nightly.yml alone may add
//     workflow_dispatch (no inputs) to its schedule, and then names no
//     secret, no environment and nothing but contents: read.
// Its YAML reader accepts only the plain style our workflows use and rejects
// everything else (tabs, anchors, aliases, merges, flow mappings, quoted keys,
// multiple documents, block scalars outside run:), so a construct it can't
// read fails the gate instead of slipping past it.
//
// Usage: workflow-policy.mjs <file>...        exit 1 on any violation
//        workflow-policy.mjs --dump <file>    print the parsed file as JSON

import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PUBLIC_VARS, optionalSecretNames, secretNames } from "../deploy/lib/config.mjs";

const ALLOWED_TRIGGERS = new Set(["pull_request", "push", "workflow_dispatch", "schedule"]);
// The deploy, drift and nightly live-check workflows (INFRA-0004, D-250): the
// only files that may name an environment, the environments each may name,
// and the triggers each must have (workflow_dispatch optional, never with
// inputs).
const DEPLOY_WORKFLOWS = {
  "deploy.yml": { environments: ["staging", "staging-live", "production-plan", "production-gate", "production"], trigger: "push", say: "push to main (and workflow_dispatch)" },
  "drift.yml": { environments: ["drift"], trigger: "schedule", say: "schedule (and workflow_dispatch)" },
  "live-nightly.yml": { environments: ["staging-live"], trigger: "schedule", say: "schedule (and workflow_dispatch)" },
  // Staging's state rotation (OPS-0009, D-317): dispatched only, by the
  // Owner's bootstrap, and only in staging's deploy concurrency group.
  "state-rotate.yml": { environments: ["staging"], trigger: "workflow_dispatch", say: "workflow_dispatch only", concurrency: "deploy-staging" },
};
const MAIN_ONLY = "github.ref == 'refs/heads/main'";
// A run: line in a deploy or drift job: one of these scripts and plain words.
const DEPLOY_RUN = /^(development\/scripts\/deploy\/[a-z0-9-]+\.sh|development\/live\/hook\/run\.sh|development\/scripts\/repo-settings\/drift\.sh)( [A-Za-z0-9_.=-]+)*$/;
const PRODUCTION_CONCURRENCY = "deploy-production";
// The full runs (PLAT-0018, D-363): check.yml's extra triggers, and the one
// job that may start one (actions: write) and what it may run.
const CHECK_WORKFLOW = "check.yml";
const CHECK_TRIGGERS = new Set(["pull_request", "push", "schedule", "workflow_dispatch"]);
const FULL_CHECK_JOB = "full-check";
// D-373: deploy.yml's production-plan job runs before the approval, so it
// reads only the secrets its job spec lists (config.mjs JOBS: read-only
// credentials and the private settings, D-428,
// config.test.mjs), each by name: an allow-list, so a write credential, an
// Owner secret or any name added later is refused, as is a reference that
// names no secret (secrets['X'], toJSON(secrets)). The production job must
// check the config fingerprint production-plan emits.
const BEFORE_APPROVAL_JOB = "production-plan";
// OVT-0007: the browser a11y nightly (D-129, D-378) may also be run by hand,
// so a fix is proved without waiting for the night: schedule and
// workflow_dispatch (no inputs) only, no environment, no secrets and no
// permission above contents: read, so a run on any ref can reach nothing.
const A11Y_NIGHTLY = "a11y-nightly.yml";

function checkA11yNightlyShape(doc, on, triggers, name, problems) {
  const ok = triggers.length === 2 && triggers.includes("schedule") && triggers.includes("workflow_dispatch") && (on.workflow_dispatch === null || on.workflow_dispatch === undefined);
  if (!ok) problems.push(`${name}: ${A11Y_NIGHTLY}: on: must be schedule and workflow_dispatch, with no workflow_dispatch inputs`);
  if (strings(doc).some((s) => /\$\{\{[^}]*\bsecrets\b/.test(s))) problems.push(`${name}: ${A11Y_NIGHTLY} reads no secret (a manual run may be on any ref)`);
  const perms = [doc.permissions, ...Object.values(isObj(doc.jobs) ? doc.jobs : {}).map((j) => (isObj(j) ? j.permissions : undefined))].filter((p) => p !== undefined);
  if (perms.some((p) => !(isObj(p) && Object.keys(p).length === 1 && p.contents === "read"))) problems.push(`${name}: ${A11Y_NIGHTLY}: permissions must be contents: read and nothing else`);
  for (const [id, job] of Object.entries(isObj(doc.jobs) ? doc.jobs : {})) {
    if (isObj(job) && job.environment !== undefined) problems.push(`${name}: jobs.${id}: ${A11Y_NIGHTLY} runs in no environment`);
  }
}

/** Each secret the job's expressions read: { named: [names], unnamed: [refs that name none] }. */
function secretsRead(job) {
  const named = [];
  const unnamed = [];
  for (const [, expr] of JSON.stringify(job).matchAll(/\$\{\{(.*?)\}\}/g)) {
    for (const m of expr.matchAll(/\bsecrets\b(\.([A-Za-z_][A-Za-z0-9_]*))?/g)) {
      if (m[2]) named.push(m[2]);
      else unnamed.push(m[0] + expr.slice(m.index + m[0].length).slice(0, 20));
    }
  }
  return { named: [...new Set(named)], unnamed };
}

/**
 * Every reference to GitHub's variables in a deploy workflow that isn't
 * exactly vars.NAME with a public name (D-428): what is wrong, naming the
 * variable where there is one. Any string that holds an expression is read
 * whole, and so is every if:, which needs no ${{ }}; letter case is ignored,
 * as GitHub ignores it. A deploy workflow reads only the public ones.
 */
function variableProblems(doc) {
  const texts = strings(doc).filter((s) => s.includes("${{"));
  const jobs = Object.values(isObj(doc.jobs) ? doc.jobs : {}).filter(isObj);
  for (const at of [...jobs, ...jobs.flatMap((j) => (Array.isArray(j.steps) ? j.steps.filter(isObj) : []))]) if (at.if !== undefined) texts.push(String(at.if));
  const out = new Set();
  for (const text of texts) {
    for (const m of text.matchAll(/(?<![A-Za-z0-9_-])vars(?![A-Za-z0-9_-])(\.([A-Za-z_][A-Za-z0-9_-]*))?/gi)) {
      if (m[2] === undefined) out.add(`a vars reference that names no variable (${text.slice(m.index, m.index + 24).trim()}): write vars.NAME (D-428)`);
      else if (!PUBLIC_VARS.includes(m[2]) || !m[0].startsWith("vars.")) out.add(`${m[0]} isn't a public variable (config.mjs, PUBLIC_VARS): a private setting is read as secrets.NAME (D-428)`);
    }
  }
  return [...out];
}
const CONFIG_OUTPUT = "needs.production-plan.outputs.config";
const FULL_CHECK_ENV = "production-gate";
const FULL_CHECK_RUN = "development/scripts/deploy/require-full-check.sh";
const ALLOWED_RUNNERS = new Set(["ubuntu-24.04"]);
// The screen-reader workflows (ACC-0003, D-128): the only files that may run
// on the hosted macOS and Windows images, each named exactly.
const SCREEN_READER_WORKFLOWS = new Set(["screen-readers.yml", "screen-readers-nightly.yml"]);
const SCREEN_READER_RUNNERS = new Set(["macos-26", "windows-2025"]);
const SCREEN_READER_JOBS = ["voiceover", "nvda"];
const SR_RUN = /^edge\/packages\/a11y-testkit\/scripts\/screen-readers\.sh (setup|run|outputs) (voiceover|nvda)$/;
const SR_BOOTSTRAP = new Set([
  "npm ci --prefix development/scripts/lib/bootstrap --no-audit --no-fund",
  'echo "$PWD/development/scripts/lib/bootstrap/node_modules/.bin" >> "$GITHUB_PATH"',
]);
const SR_REPORT_RUN = "node edge/packages/a11y-testkit/scripts/issues.mjs";
// The only if: under which a job may hold issues: write (D-126, D-128).
const MAIN_SCHEDULE = "github.event_name == 'schedule' && github.ref == 'refs/heads/main'";
const ISSUES_WRITE_IF = new Set([MAIN_SCHEDULE, `always() && ${MAIN_SCHEDULE}`]);
const UPLOAD_ARTIFACT = "actions/upload-artifact@";
// The only actions a workflow may use, each at the exact commit we reviewed.
// Any other ref (a tag, a short SHA, another full SHA such as an impostor
// commit pushed to a fork) is refused here as well as by zizmor, so a PR that
// switches zizmor's pin audit off (e.g. with a workflow lockfile) still fails.
// Updating an action means editing this list.
export const ALLOWED_USES = new Set([
  "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1", // v7.0.1
  "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce", // v7.2.0
  "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9", // v7.0.2 (ACC-0003, D-126)
]);
const FULL_SHA = /^[^@\s]+@[0-9a-f]{40}$/;

class Unreadable extends Error {}

// ------------------------------------------------------------------ reader

const KEY = /^([A-Za-z0-9_][A-Za-z0-9_.\-/]*):(?:[ ](.*))?$/;

function stripComment(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "#" && (i === 0 || text[i - 1] === " ")) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text.trimEnd();
}

function parseScalar(raw, where) {
  const s = raw.trim();
  if (s === "") return null;
  const first = s[0];
  if (first === "&" || first === "*" || first === "!" || first === "{" || first === "%" || first === "@" || first === "`") {
    throw new Unreadable(`${where}: unsupported YAML (${first}...)`);
  }
  if (first === '"') {
    if (s.length < 2 || !s.endsWith('"')) throw new Unreadable(`${where}: unterminated string`);
    try {
      return JSON.parse(s);
    } catch {
      throw new Unreadable(`${where}: unsupported escape in string`);
    }
  }
  if (first === "'") {
    if (s.length < 2 || !s.endsWith("'")) throw new Unreadable(`${where}: unterminated string`);
    const body = s.slice(1, -1);
    if (/(^|[^'])'([^']|$)/.test(body)) throw new Unreadable(`${where}: stray quote`);
    return body.replaceAll("''", "'");
  }
  if (first === "[") {
    if (!s.endsWith("]")) throw new Unreadable(`${where}: unterminated list`);
    const inner = s.slice(1, -1).trim();
    if (inner === "") return [];
    return inner.split(",").map((part) => {
      const v = parseScalar(part, where);
      if (Array.isArray(v) || v === null) throw new Unreadable(`${where}: nested or empty list item`);
      return v;
    });
  }
  if (first === "|" || first === ">") throw new Unreadable(`${where}: block scalar outside run:`);
  if (/: |:$/.test(s) || s.includes(" #")) throw new Unreadable(`${where}: ambiguous plain scalar`);
  return s;
}

export function readYaml(text, name = "input") {
  if (text.includes("\t")) throw new Unreadable(`${name}: tab character`);
  const lines = text.split("\n").map((raw, i) => ({ raw, n: i + 1 }));
  let i = 0;

  const indentOf = (raw) => raw.length - raw.trimStart().length;
  const isSkippable = (raw) => raw.trim() === "" || raw.trimStart().startsWith("#");

  // Next structural line, skipping blanks and full-line comments.
  function peek() {
    while (i < lines.length && isSkippable(lines[i].raw)) i++;
    if (i >= lines.length) return null;
    const { raw, n } = lines[i];
    const content = stripComment(raw.trimStart());
    if (content === "---" || content === "..." || content.startsWith("--- ") || content.startsWith("%")) {
      throw new Unreadable(`${name}:${n}: multiple documents or directives`);
    }
    return { indent: lines[i].indentOverride ?? indentOf(raw), content: lines[i].contentOverride ?? content, n };
  }

  function blockScalar(parentIndent) {
    const out = [];
    i++;
    while (i < lines.length) {
      const { raw } = lines[i];
      if (raw.trim() !== "" && indentOf(raw) <= parentIndent) break;
      out.push(raw);
      i++;
    }
    const nonEmpty = out.filter((l) => l.trim() !== "");
    const cut = nonEmpty.length ? Math.min(...nonEmpty.map(indentOf)) : 0;
    return out.map((l) => l.slice(cut)).join("\n").replace(/\n+$/, "") + "\n";
  }

  function parseBlock(indent) {
    const line = peek();
    if (!line || line.indent !== indent) return null;
    return line.content === "-" || line.content.startsWith("- ") ? parseSeq(indent) : parseMap(indent);
  }

  function parseValueAfterKey(key, rest, indent, n) {
    if (rest !== undefined && rest !== "") {
      if (/^[|>][-+]?$/.test(rest)) {
        if (key !== "run") throw new Unreadable(`${name}:${n}: block scalar outside run:`);
        return blockScalar(indent);
      }
      i++;
      return parseScalar(rest, `${name}:${n}`);
    }
    i++;
    const next = peek();
    if (!next) return null;
    if (next.indent > indent) return parseBlock(next.indent);
    if (next.indent === indent && (next.content === "-" || next.content.startsWith("- "))) return parseSeq(indent);
    return null;
  }

  function parseMap(indent) {
    const out = {};
    for (;;) {
      const line = peek();
      if (!line || line.indent < indent) break;
      if (line.indent > indent) throw new Unreadable(`${name}:${line.n}: unexpected indentation`);
      if (line.content === "-" || line.content.startsWith("- ")) break;
      const m = KEY.exec(line.content);
      if (!m) throw new Unreadable(`${name}:${line.n}: unsupported key syntax`);
      const key = m[1];
      if (Object.hasOwn(out, key)) throw new Unreadable(`${name}:${line.n}: duplicate key ${key}`);
      out[key] = parseValueAfterKey(key, m[2], indent, line.n);
    }
    return out;
  }

  function parseSeq(indent) {
    const out = [];
    for (;;) {
      const line = peek();
      if (!line || line.indent !== indent || !(line.content === "-" || line.content.startsWith("- "))) break;
      const rest = line.content === "-" ? "" : line.content.slice(2).trimStart();
      if (rest === "") {
        i++;
        const next = peek();
        out.push(next && next.indent > indent ? parseBlock(next.indent) : null);
      } else if (KEY.test(rest)) {
        // "- key: value" starts a mapping whose keys sit where "key" does.
        const childIndent = indent + (line.content.length - rest.length);
        lines[i].indentOverride = childIndent;
        lines[i].contentOverride = rest;
        out.push(parseMap(childIndent));
      } else {
        i++;
        out.push(parseScalar(rest, `${name}:${line.n}`));
      }
    }
    return out;
  }

  const first = peek();
  if (!first) throw new Unreadable(`${name}: empty`);
  if (first.indent !== 0) throw new Unreadable(`${name}:${first.n}: top level must not be indented`);
  const doc = parseBlock(0);
  const rest = peek();
  if (rest) throw new Unreadable(`${name}:${rest.n}: could not read this line`);
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) throw new Unreadable(`${name}: top level must be a mapping`);
  return doc;
}

// ------------------------------------------------------------------- rules

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function checkSteps(steps, where, problems, job = null) {
  if (steps === undefined || steps === null) return;
  if (!Array.isArray(steps)) return problems.push(`${where}: steps must be a list`);
  steps.forEach((step, k) => {
    const at = `${where}.steps[${k}]`;
    if (!isObj(step)) return problems.push(`${at}: a step must be a mapping`);
    if (step.uses !== undefined) {
      const uses = String(step.uses);
      if (uses.startsWith("./") || uses.startsWith("../")) problems.push(`${at}: local actions are not allowed`);
      else if (uses.startsWith("docker://")) problems.push(`${at}: docker:// actions are not allowed`);
      else if (!FULL_SHA.test(uses)) problems.push(`${at}: ${uses} must be pinned to a full commit SHA`);
      else if (!ALLOWED_USES.has(uses)) problems.push(`${at}: ${uses} is not an allowed action at a reviewed commit`);
      // Deploy and drift jobs hold secrets; nothing of theirs leaves as an artifact.
      if (uses.startsWith(UPLOAD_ARTIFACT) && job && job.environment !== undefined) problems.push(`${at}: upload-artifact is not allowed in a job with an environment`);
    }
    if (step.run !== undefined && String(step.run).includes("${{")) {
      problems.push(`${at}: "\${{" in run: (pass contexts through env:)`);
    }
  });
}

function checkPermissions(perms, where, required, problems, issuesWrite = null, actionsWrite = null) {
  if (perms === undefined) {
    if (required) problems.push(`${where}: missing (declare contents: read)`);
    return;
  }
  if (!isObj(perms)) return problems.push(`${where}: must be a mapping of scopes to read or none`);
  for (const [scope, level] of Object.entries(perms)) {
    if (scope === "issues" && level === "write" && issuesWrite !== null) {
      // A job (never the workflow level): see issuesWriteProblem.
      if (issuesWrite) problems.push(`${where}.issues: write is allowed only on a job of a schedule-only workflow, with no environment and no other scope above read, whose if: is exactly ${MAIN_SCHEDULE} (alone or after "always() && "): ${issuesWrite}`);
      continue;
    }
    if (scope === "actions" && level === "write" && actionsWrite !== null) {
      // A job (never the workflow level): see actionsWriteProblem.
      if (actionsWrite) problems.push(`${where}.actions: write is allowed only on deploy.yml's ${FULL_CHECK_JOB} job, in environment ${FULL_CHECK_ENV}, main only, with no other scope above read, whose run: is ${FULL_CHECK_RUN} alone: ${actionsWrite}`);
      continue;
    }
    if (level !== "read" && level !== "none") problems.push(`${where}.${scope}: ${level} is broader than read`);
  }
}

// Why a job may not hold issues: write, or "" when it may (D-126, D-128).
function issuesWriteProblem(job, triggers) {
  if (!(triggers.length === 1 && triggers[0] === "schedule")) return "the workflow has a trigger other than schedule";
  if (job.environment !== undefined) return "the job has an environment";
  const others = Object.entries(job.permissions).filter(([scope, level]) => scope !== "issues" && level !== "read" && level !== "none");
  if (others.length > 0) return `the job also holds ${others.map(([s, l]) => `${s}: ${l}`).join(", ")}`;
  if (typeof job.if !== "string" || !ISSUES_WRITE_IF.has(job.if.trim())) return `its if: is ${JSON.stringify(job.if ?? null)}`;
  return "";
}

// Why a job may not hold actions: write, or "" when it may (D-363): it starts
// check.yml's full run before production, and nothing else.
function actionsWriteProblem(job, id, name) {
  if (basename(name) !== "deploy.yml" || id !== FULL_CHECK_JOB) return `the job is not deploy.yml's ${FULL_CHECK_JOB}`;
  if (job.environment !== FULL_CHECK_ENV) return `its environment is ${JSON.stringify(job.environment ?? null)}`;
  if (typeof job.if !== "string" || job.if.trim() !== MAIN_ONLY) return `its if: is ${JSON.stringify(job.if ?? null)}`;
  const others = Object.entries(job.permissions).filter(([scope, level]) => scope !== "actions" && level !== "read" && level !== "none");
  if (others.length > 0) return `the job also holds ${others.map(([s, l]) => `${s}: ${l}`).join(", ")}`;
  const runs = (Array.isArray(job.steps) ? job.steps : []).filter((s) => isObj(s) && s.run !== undefined).map((s) => String(s.run).trim());
  if (runs.length !== 1 || runs[0] !== FULL_CHECK_RUN) return `its run: lines are ${JSON.stringify(runs)}`;
  return "";
}

function strings(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
  return out;
}

// Names that change what a run: line's interpreter loads or finds, refused in
// deploy and drift workflows so the run: allow-list means what it says.
const STARTUP_ENV = /^(BASH_ENV|ENV|SHELLOPTS|BASHOPTS|PS4|PATH|IFS|NODE_OPTIONS|NODE_PATH|LD_[A-Z_]+|DYLD_[A-Z_]+|BASH_FUNC_.*|PYTHON[A-Z_]*|PERL5[A-Z_]*|RUBYOPT|GIT_[A-Z_]+)$/;
function checkStartupEnv(env, at, problems) {
  if (!isObj(env)) return;
  for (const k of Object.keys(env)) if (STARTUP_ENV.test(k)) problems.push(`${at}: env ${k} is not allowed in a deploy or drift workflow (it changes what the scripts' interpreter loads)`);
}

const readsSecrets = (v) => strings(v).some((s) => /\$\{\{[^}]*\bsecrets\b/.test(s));

// The deploy shape (INFRA-0004): see the header.
function checkDeployShape(doc, name, problems) {
  const base = basename(name);
  const shape = DEPLOY_WORKFLOWS[base];
  const on = isObj(doc.on) ? doc.on : {};
  const triggers = typeof doc.on === "string" ? [doc.on] : Array.isArray(doc.on) ? doc.on.map(String) : Object.keys(on);
  // A parked screen-reader workflow (D-129) is workflow_dispatch alone; its
  // own shape check below refuses anything else.
  const a11yNightly = base === A11Y_NIGHTLY;
  if (triggers.includes("workflow_dispatch") && !shape && !SCREEN_READER_WORKFLOWS.has(base) && base !== CHECK_WORKFLOW && !a11yNightly) problems.push(`${name}: trigger workflow_dispatch is allowed only in deploy.yml and drift.yml (and live-nightly.yml, D-250; state-rotate.yml, D-317; check.yml, D-363; a11y-nightly.yml, OVT-0007; or alone in a parked screen-reader workflow, D-129)`);
  // schedule: drift.yml (its shape below), or a workflow whose only trigger is
  // schedule, which GitHub runs on the default branch only (D-126, D-128).
  // check.yml may add the nightly full run and a manual one (D-363); its
  // shape is checked below.
  const checkYml = base === CHECK_WORKFLOW;
  if (triggers.includes("schedule") && !shape && !checkYml && !a11yNightly && triggers.length !== 1) problems.push(`${name}: schedule is allowed only in a workflow whose only trigger is schedule (or drift.yml, live-nightly.yml, check.yml and a11y-nightly.yml)`);
  if (a11yNightly && triggers.includes("workflow_dispatch")) checkA11yNightlyShape(doc, on, triggers, name, problems);
  if (checkYml && (triggers.includes("schedule") || triggers.includes("workflow_dispatch"))) checkCheckShape(doc, on, triggers, name, problems);
  if (strings(doc).some((s) => /wrangler/i.test(s))) {
    problems.push(`${name}: wrangler is named in a workflow; it runs only through the guard (development/scripts/environments/wrangler.mjs), inside the deploy scripts`);
  }
  if (readsSecrets({ env: doc.env, defaults: doc.defaults })) problems.push(`${name}: secrets are read only in a job with an environment, never at the workflow level`);
  if (shape) {
    const others = triggers.filter((t) => t !== shape.trigger && t !== "workflow_dispatch");
    let ok = triggers.includes(shape.trigger) && others.length === 0;
    if (ok && shape.trigger === "push") {
      const p = on.push;
      ok = isObj(p) && Object.keys(p).join(",") === "branches" && Array.isArray(p.branches) && p.branches.length === 1 && p.branches[0] === "main";
    }
    if (ok && triggers.includes("workflow_dispatch") && on.workflow_dispatch !== null && on.workflow_dispatch !== undefined) ok = false;
    if (!ok) problems.push(`${name}: ${base}: on: must be ${shape.say}, with no workflow_dispatch inputs`);
    if (doc.defaults !== undefined) problems.push(`${name}: defaults: is not allowed in ${base} (shell and working directory stay GitHub's)`);
    checkStartupEnv(doc.env, name, problems);
    for (const p of variableProblems(doc)) problems.push(`${name}: ${p}`);
  }
  for (const [id, job] of Object.entries(isObj(doc.jobs) ? doc.jobs : {})) {
    if (!isObj(job)) continue;
    const at = `${name}: jobs.${id}`;
    if (job.secrets !== undefined) problems.push(`${at}: secrets: inherit (or any job-level secrets:) is not allowed`);
    const env = job.environment;
    if (env !== undefined) {
      if (typeof env !== "string" || !/^[a-z][a-z0-9-]*$/.test(env)) problems.push(`${at}: environment must be a plain name`);
      else if (!shape) problems.push(`${at}: environment is allowed only in deploy.yml and drift.yml (and live-nightly.yml, D-250; state-rotate.yml, D-317)`);
      else if (!shape.environments.includes(env)) problems.push(`${at}: environment ${env} is not allowed in ${base}`);
      // The Owner's production approval sits in production-gate, and
      // production's secrets come only after its full check (D-363).
      if (env === FULL_CHECK_ENV && id !== FULL_CHECK_JOB) problems.push(`${at}: environment ${FULL_CHECK_ENV} is allowed only on a job named ${FULL_CHECK_JOB}`);
      if (env === "production") {
        const needs = typeof job.needs === "string" ? [job.needs] : Array.isArray(job.needs) ? job.needs.map(String) : [];
        const gate = isObj(doc.jobs) ? doc.jobs[FULL_CHECK_JOB] : undefined;
        if (!needs.includes(FULL_CHECK_JOB) || !isObj(gate) || gate.environment !== FULL_CHECK_ENV) problems.push(`${at}: environment production needs: must name ${FULL_CHECK_JOB}, a job in environment ${FULL_CHECK_ENV}`);
      }
      if (base === "deploy.yml" && env === BEFORE_APPROVAL_JOB) {
        const allowed = new Set([...secretNames(BEFORE_APPROVAL_JOB), ...optionalSecretNames(BEFORE_APPROVAL_JOB)]);
        const { named, unnamed } = secretsRead(job);
        for (const n of named.filter((n) => !allowed.has(n))) problems.push(`${at}: ${n} can't be read before the approval (D-373: ${BEFORE_APPROVAL_JOB} reads only the read-only credentials and private settings its job spec lists)`);
        for (const r of unnamed) problems.push(`${at}: a secrets reference that names no secret (${r.trim()}) can't be read before the approval (D-373: read each listed secret as secrets.NAME)`);
      }
      if (base === "deploy.yml" && env === "production" && !/needs\.production-plan\.outputs\.config(?![A-Za-z0-9_])/.test(JSON.stringify(job))) problems.push(`${at}: production must read ${CONFIG_OUTPUT} (D-373: it deploys only the config checked before the approval)`);
      if (base === "deploy.yml" && env === "production" && !/needs\.production-plan\.outputs\.copies(?![A-Za-z0-9_])/.test(JSON.stringify(job))) problems.push(`${at}: production must read needs.production-plan.outputs.copies (OPS-0005: it loads lost data only from the copies named before the approval)`);
      if (shape?.concurrency !== undefined) {
        const c = job.concurrency;
        if (!isObj(c) || c.group !== shape.concurrency || String(c["cancel-in-progress"]) !== "false") {
          problems.push(`${at}: ${base} needs concurrency: group ${shape.concurrency} with cancel-in-progress: false`);
        }
      }
      if (env === "production") {
        const c = job.concurrency;
        if (!isObj(c) || c.group !== PRODUCTION_CONCURRENCY || String(c["cancel-in-progress"]) !== "false") {
          problems.push(`${at}: production needs concurrency: group ${PRODUCTION_CONCURRENCY} with cancel-in-progress: false`);
        }
      }
    } else if (readsSecrets(job)) {
      problems.push(`${at}: secrets are read only in a job with an environment`);
    }
    if (!shape) continue;
    if (typeof job.if !== "string" || job.if.trim() !== MAIN_ONLY) problems.push(`${at}: if: must be exactly ${MAIN_ONLY}`);
    if (job.defaults !== undefined) problems.push(`${at}: defaults: is not allowed in ${base} (shell and working directory stay GitHub's)`);
    checkStartupEnv(job.env, at, problems);
    (Array.isArray(job.steps) ? job.steps : []).forEach((step, k) => {
      if (!isObj(step)) return;
      checkStartupEnv(step.env, `${at}.steps[${k}]`, problems);
      if (step.shell !== undefined) problems.push(`${at}.steps[${k}]: shell: is not allowed in ${base}`);
      if (step["working-directory"] !== undefined) problems.push(`${at}.steps[${k}]: working-directory: is not allowed in ${base}`);
      if (step.run === undefined) return;
      for (const line of String(step.run).split("\n").map((l) => l.trim()).filter((l) => l !== "")) {
        if (!DEPLOY_RUN.test(line)) problems.push(`${at}.steps[${k}]: run: may only call development/scripts/deploy/*.sh, development/live/hook/run.sh or development/scripts/repo-settings/drift.sh, got: ${line.slice(0, 80)}`);
      }
    });
  }
}

export function checkWorkflow(doc, name) {
  const problems = [];
  const on = doc.on;
  const triggers = typeof on === "string" ? [on] : Array.isArray(on) ? on : isObj(on) ? Object.keys(on) : [];
  if (triggers.length === 0) problems.push(`${name}: no triggers (on:)`);
  for (const t of triggers) if (!ALLOWED_TRIGGERS.has(String(t))) problems.push(`${name}: trigger ${t} is not allowed`);
  checkDeployShape(doc, name, problems);
  const screenReaders = SCREEN_READER_WORKFLOWS.has(basename(name));
  if (screenReaders) checkScreenReaderShape(doc, name, problems);
  const runners = screenReaders ? new Set([...ALLOWED_RUNNERS, ...SCREEN_READER_RUNNERS]) : ALLOWED_RUNNERS;
  checkPermissions(doc.permissions, `${name}: permissions`, true, problems);
  if (!isObj(doc.jobs)) problems.push(`${name}: jobs must be a mapping`);
  for (const [id, job] of Object.entries(isObj(doc.jobs) ? doc.jobs : {})) {
    const at = `${name}: jobs.${id}`;
    if (!isObj(job)) {
      problems.push(`${at}: a job must be a mapping`);
      continue;
    }
    checkPermissions(job.permissions, `${at}.permissions`, false, problems, isObj(job.permissions) ? issuesWriteProblem(job, triggers.map(String)) : null, isObj(job.permissions) ? actionsWriteProblem(job, id, name) : null);
    if (job.uses !== undefined) problems.push(`${at}: reusable workflows (jobs.<id>.uses) are not allowed`);
    if (job.container !== undefined) problems.push(`${at}: job containers are not allowed`);
    if (job.services !== undefined) problems.push(`${at}: services are not allowed`);
    if (job.uses === undefined && !(typeof job["runs-on"] === "string" && runners.has(job["runs-on"]))) {
      problems.push(`${at}: runs-on must be one of ${[...runners].join(", ")}`);
    }
    checkSteps(job.steps, at, problems, job);
  }
  return problems;
}

// check.yml with its full runs (D-363): the four triggers only, the manual
// one with no inputs, and nothing a scheduled or manual run on main could use
// beyond a pull request's: no secret, no environment, nothing above read.
function checkCheckShape(doc, on, triggers, name, problems) {
  for (const t of triggers) if (!CHECK_TRIGGERS.has(t)) problems.push(`${name}: check.yml: trigger ${t} is not allowed with its full runs`);
  if (on.workflow_dispatch !== null && on.workflow_dispatch !== undefined) problems.push(`${name}: check.yml: workflow_dispatch takes no inputs`);
  if (readsSecrets(doc)) problems.push(`${name}: check.yml names a secret; with schedule and workflow_dispatch it may name none`);
  const perms = [["permissions", doc.permissions]];
  for (const [id, job] of Object.entries(isObj(doc.jobs) ? doc.jobs : {})) {
    if (!isObj(job)) continue;
    if (job.environment !== undefined) problems.push(`${name}: jobs.${id}: check.yml may name no environment`);
    perms.push([`jobs.${id}.permissions`, job.permissions]);
  }
  for (const [at, p] of perms) {
    if (!isObj(p)) continue;
    for (const [scope, level] of Object.entries(p)) if (level !== "read" && level !== "none") problems.push(`${name}: ${at}.${scope}: check.yml holds nothing above read`);
  }
}

// The screen-reader shape (ACC-0003): see the header.
function checkScreenReaderShape(doc, name, problems) {
  const base = basename(name);
  const nightly = base === "screen-readers-nightly.yml";
  const on = isObj(doc.on) ? doc.on : {};
  const triggers = typeof doc.on === "string" ? [doc.on] : Array.isArray(doc.on) ? doc.on.map(String) : Object.keys(on);
  // Parked (D-129): workflow_dispatch alone, with no inputs. A dispatched
  // nightly runs nothing (its jobs' if: needs a scheduled run on main), and
  // holds no issues: write (issuesWriteProblem needs a schedule-only workflow).
  const parked = triggers.length === 1 && triggers[0] === "workflow_dispatch" && on.workflow_dispatch === null;
  if (nightly) {
    if (!(triggers.length === 1 && triggers[0] === "schedule") && !parked) problems.push(`${name}: screen-readers-nightly.yml: on: must be schedule only (or, parked, workflow_dispatch alone with no inputs)`);
  } else {
    const pr = on.pull_request;
    const ok = triggers.length === 1 && triggers[0] === "pull_request" && isObj(pr) && Object.keys(pr).join(",") === "paths" && Array.isArray(pr.paths) && pr.paths.length > 0;
    if (!ok && !parked) problems.push(`${name}: screen-readers.yml: on: must be pull_request with paths: only (or, parked, workflow_dispatch alone with no inputs)`);
  }
  const shellOk = (v) => v === undefined || v === "bash";
  const defaultsShell = (d) => (isObj(d) && isObj(d.run) ? d.run.shell : undefined);
  if (!shellOk(defaultsShell(doc.defaults))) problems.push(`${name}: shell: must be bash in a screen-reader workflow`);
  checkSrEnv(doc.env, name, problems);
  for (const [id, job] of Object.entries(isObj(doc.jobs) ? doc.jobs : {})) {
    if (!isObj(job)) continue;
    const at = `${name}: jobs.${id}`;
    if (nightly && (typeof job.if !== "string" || !ISSUES_WRITE_IF.has(job.if.trim()))) problems.push(`${at}: if: must be exactly ${MAIN_SCHEDULE}, alone or after "always() && "`);
    if (!shellOk(defaultsShell(job.defaults))) problems.push(`${at}: shell: must be bash in a screen-reader workflow`);
    checkSrEnv(job.env, at, problems);
    // The nightly's report job, and any job holding issues: write, run only
    // issues.mjs (a parked report job holds no issues: write, D-129).
    const report = nightly && (id === "report" || (isObj(job.permissions) && job.permissions.issues === "write"));
    (Array.isArray(job.steps) ? job.steps : []).forEach((step, k) => {
      if (!isObj(step)) return;
      const sat = `${at}.steps[${k}]`;
      checkSrEnv(step.env, sat, problems);
      if (!shellOk(step.shell)) problems.push(`${sat}: shell: must be bash in a screen-reader workflow`);
      if (step["working-directory"] !== undefined) problems.push(`${sat}: working-directory: is not allowed in a screen-reader workflow`);
      if (step.run === undefined) return;
      for (const line of String(step.run).split("\n").map((l) => l.trim()).filter((l) => l !== "")) {
        const allowed = report ? line === SR_REPORT_RUN : SR_RUN.test(line) || SR_BOOTSTRAP.has(line);
        if (!allowed) problems.push(`${sat}: run: may only call the testkit's screen-readers.sh <setup|run|outputs> <voiceover|nvda>, the pinned pnpm bootstrap, or (in the nightly report job) ${SR_REPORT_RUN}; got: ${line.slice(0, 80)}`);
      }
    });
  }
}

function checkSrEnv(env, at, problems) {
  if (!isObj(env)) return;
  for (const k of Object.keys(env)) if (STARTUP_ENV.test(k)) problems.push(`${at}: env ${k} is not allowed in a screen-reader workflow (it changes what the scripts' interpreter loads)`);
}

// The reader jobs of the two screen-reader workflows must be the same apart
// from if:, so a pull request can't test something other than what runs
// nightly (ACC-0003).
export function checkScreenReaderPair(prDoc, nightlyDoc) {
  const problems = [];
  const jobsOf = (d) => (isObj(d) && isObj(d.jobs) ? d.jobs : {});
  for (const id of SCREEN_READER_JOBS) {
    const a = jobsOf(prDoc)[id];
    const b = jobsOf(nightlyDoc)[id];
    if (!isObj(a) || !isObj(b)) {
      problems.push(`reader job ${id} must be in both screen-readers.yml and screen-readers-nightly.yml`);
      continue;
    }
    const strip = (j) => JSON.stringify(Object.fromEntries(Object.entries(j).filter(([k]) => k !== "if")));
    if (strip(a) !== strip(b)) problems.push(`reader job ${id} differs between screen-readers.yml and screen-readers-nightly.yml (only if: may differ)`);
  }
  return problems;
}

export function checkAction(doc, name) {
  const problems = [];
  const runs = isObj(doc.runs) ? doc.runs : {};
  if (String(runs.using) === "docker") problems.push(`${name}: Docker actions are not allowed`);
  if (typeof runs.image === "string") problems.push(`${name}: action images are not allowed`);
  checkSteps(runs.steps, `${name}: runs`, problems);
  return problems;
}

// GitHub (and zizmor) treat every file directly under .github/workflows/ as a
// workflow, whatever its name, so the path decides before the file name does.
export function isWorkflowPath(file) {
  return /(^|\/)\.github\/workflows\/[^/]+$/.test(file.replaceAll("\\", "/"));
}

function main(argv) {
  if (argv[0] === "--dump") {
    const file = argv[1];
    if (!file) return 2;
    try {
      console.log(JSON.stringify(readYaml(readFileSync(file, "utf8"), file), null, 2));
      return 0;
    } catch (e) {
      console.error(e instanceof Unreadable ? e.message : String(e));
      return 1;
    }
  }
  let problems = [];
  for (const file of argv) {
    // Only lower-case .yml/.yaml files belong in .github/workflows/; anything
    // else there is refused rather than guessed about (and isn't skipped).
    if (isWorkflowPath(file) && !/\.ya?ml$/.test(file)) {
      problems.push(`${file}: only .yml or .yaml files may sit in .github/workflows/`);
      continue;
    }
    try {
      const doc = readYaml(readFileSync(file, "utf8"), file);
      const isAction = !isWorkflowPath(file) && /^action\.ya?ml$/.test(basename(file));
      problems = problems.concat(isAction ? checkAction(doc, file) : checkWorkflow(doc, file));
    } catch (e) {
      problems.push(e instanceof Unreadable ? `${e.message} (the policy reader refuses what it doesn't model)` : `${file}: ${e}`);
    }
  }
  // The two screen-reader workflows go together, or not at all.
  const sr = argv.filter((f) => isWorkflowPath(f) && SCREEN_READER_WORKFLOWS.has(basename(f)));
  if (sr.length > 0) {
    const pr = sr.find((f) => basename(f) === "screen-readers.yml");
    const nightly = sr.find((f) => basename(f) === "screen-readers-nightly.yml");
    if (!pr || !nightly) problems.push("screen-readers.yml and screen-readers-nightly.yml must both be present");
    else {
      try {
        problems = problems.concat(checkScreenReaderPair(readYaml(readFileSync(pr, "utf8"), pr), readYaml(readFileSync(nightly, "utf8"), nightly)));
      } catch {
        // Already reported above as unreadable.
      }
    }
  }
  for (const p of problems) console.error(`policy: ${p}`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exit(main(process.argv.slice(2)));
