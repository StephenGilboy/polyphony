#!/usr/bin/env node
// PLAT-0025 PR 2 (D-428): the Owner's command for the private settings
// (PRIVATE_CONFIG: limits, caps and other operating numbers). A GitHub
// secret can't be read back, so the Owner keeps one file, outside every git
// checkout and readable by no one else, and this stores the settings from it:
//   { "staging": { "<NAME>": { ... } }, "production": { "<NAME>": { ... } } }
// staging's go to the staging environment, production's to production-plan
// and production. --first also writes a "copied" member, a digest of each
// value it copied, so a variable changed by hand since then can be told from
// a value changed in the file.
//
// Four calls, each one thing, so a mistyped path can't do another:
//   --first <file>             makes the file from today's variables; stores nothing
//   <file>                     stores every setting from the file; makes and deletes nothing
//   --check <file>             judges and lists; changes nothing
//   --remove-variables <file>  deletes the old variables; stores nothing
// Repeating a call is the repair for one that stopped half-way.
//
// Pre-flight first in every call, read-only, every gap in one list. Lines
// name settings, members, environments and rules, never a value, and a value
// goes to gh on stdin only. Exit 0 when done (or sound), 1 on any gap or a
// failed write, 2 on usage.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { linkSync, lstatSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PRIVATE_CONFIG } from "../../environments/lib/guard.mjs";
import { readYaml } from "../../lib/workflow-policy.mjs";
import { settingProblem } from "./config.mjs";
import { canonicalJson } from "./plan-digest.mjs";
import { httpStatus, insideCheckout, repoFromGit } from "./repertoire-config-set.mjs";

export const USAGE = "usage: private-config.sh [--first | --check | --remove-variables] <file> [--file-wins] [--repo <owner/name>]";
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MODES = { "--first": "first", "--check": "check", "--remove-variables": "remove" };
/** The file's parts, and the GitHub environments each is stored in, in the order they are written. */
export const PARTS = Object.freeze({ staging: ["staging"], production: ["production-plan", "production"] });
const ENVIRONMENTS = Object.values(PARTS).flat();
const partOf = (env) => (env === "staging" ? "staging" : "production");
const DEPLOY = ".github/workflows/deploy.yml";
// Each setting fills a Worker's config, and a Worker already tagged with a commit is skipped, so a re-run changes nothing.
const TAKES_EFFECT = "each takes effect at the next deploy of a newer commit";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const say = (l) => `private-config: ${l}`;

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A value in one spelling, so spacing and member order don't count as a change. */
function spelled(value) {
  return isObject(value) ? canonicalJson(value) : JSON.stringify(value ?? null);
}
/** The same for a variable's text; text that isn't a JSON object is only ever itself. */
const spelledText = (raw) => {
  const v = parseJson(raw);
  return isObject(v) ? spelled(v) : `text:${raw}`;
};
const digest = (s) => createHash("sha256").update(s).digest("hex");

/** argv -> { mode, file, fileWins, repo } or { usage }. */
export function parseArgs(argv) {
  const out = { mode: undefined, fileWins: false, repo: undefined };
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (Object.hasOwn(MODES, a)) {
      if (out.mode !== undefined) return { usage: USAGE };
      out.mode = MODES[a];
    } else if (a === "--file-wins") out.fileWins = true;
    else if (a === "--repo") {
      out.repo = argv[++i];
      if (!out.repo) return { usage: USAGE };
    } else if (a.startsWith("-") || a === "") return { usage: USAGE };
    else files.push(a);
  }
  out.mode ??= "store";
  if (files.length !== 1 || (out.fileWins && out.mode === "first")) return { usage: USAGE };
  return { ...out, file: files[0] };
}

/** What each environment holds now: { env: { secrets: Set, variables: Map } }, and the gaps in reading it. */
function readEnvironments(gh, repo, gaps) {
  const out = {};
  for (const env of ENVIRONMENTS) {
    const s = gh(["secret", "list", "--repo", repo, "--env", env, "--json", "name"]);
    const v = gh(["variable", "list", "--repo", repo, "--env", env, "--json", "name,value"]);
    const [secrets, variables] = [s, v].map((r) => (r.status === 0 ? parseJson(r.stdout) : undefined));
    if (!Array.isArray(secrets)) gaps.push(`${env}: its secrets' names can't be read with this login${httpStatus(s.stderr)}`);
    if (!Array.isArray(variables)) gaps.push(`${env}: its variables can't be read with this login${httpStatus(v.stderr)}`);
    if (Array.isArray(secrets) && Array.isArray(variables)) out[env] = { secrets: new Set(secrets.map((x) => x.name)), variables: new Map(variables.map((x) => [x.name, x.value])) };
  }
  return out;
}

/** The gaps in the file's shape: a missing part or setting by name; an entry the command doesn't know, never repeated. */
function shapeGaps(doc) {
  if (!isObject(doc)) return ["the file isn't a JSON object with a staging and a production part"];
  const gaps = [];
  const strangers = (o, known, where) => {
    const n = Object.keys(o).filter((k) => !known.includes(k)).length;
    if (n) gaps.push(`${where} has ${n} ${n === 1 ? "entry" : "entries"} this command doesn't know; it takes ${known.join(", ")}`);
  };
  strangers(doc, [...Object.keys(PARTS), "copied"], "the file");
  for (const part of Object.keys(PARTS)) {
    if (!isObject(doc[part])) {
      gaps.push(`the file has no ${part} part`);
      continue;
    }
    strangers(doc[part], PRIVATE_CONFIG, `the file's ${part} part`);
    for (const n of PRIVATE_CONFIG) {
      if (!Object.hasOwn(doc[part], n)) gaps.push(`${part}: ${n} is missing from the file; add it`);
      else if (!isObject(doc[part][n])) gaps.push(`${part}: ${n} must be a JSON object, not text or a number`);
    }
  }
  if (doc.copied !== undefined && !isObject(doc.copied)) gaps.push("the file's copied member isn't what --first writes; remove it");
  return gaps;
}

/** The gaps in the values: each judged as the deploy judges it at a job's start, with that environment's own public variables. */
function valueGaps(doc, github) {
  const gaps = [];
  for (const part of Object.keys(PARTS)) {
    const env = { ...Object.fromEntries(github[part].variables), ...Object.fromEntries(PRIVATE_CONFIG.map((n) => [n, JSON.stringify(doc[part][n])])) };
    for (const n of PRIVATE_CONFIG) {
      const p = settingProblem(n, env);
      if (p !== null) gaps.push(`${part}: ${p}`);
    }
  }
  return gaps;
}

/** Each variable that still exists and is neither the file's value nor the one --first copied: someone changed it by hand. */
function handChanged(doc, github) {
  return ENVIRONMENTS.flatMap((env) =>
    PRIVATE_CONFIG.filter((n) => {
      const raw = github[env].variables.get(n);
      if (raw === undefined) return false;
      const now = spelledText(raw);
      const copied = doc.copied?.[partOf(env)];
      return now !== spelled(doc[partOf(env)][n]) && !(isObject(copied) && copied[n] === digest(now));
    }).map((n) => ({ env, n })),
  );
}

/** Which private settings a deploy.yml doesn't read as secrets in each job that needs them, as "<job>: <names>" lines. */
export function unreadSecrets(text) {
  let jobs;
  try {
    jobs = readYaml(text, DEPLOY).jobs;
  } catch {
    return ["it can't be read"];
  }
  return ENVIRONMENTS.flatMap((env) => {
    const job = JSON.stringify(Object.values(isObject(jobs) ? jobs : {}).find((j) => j?.environment === env) ?? null);
    const missing = PRIVATE_CONFIG.filter((n) => !job.includes(`\${{ secrets.${n} }}`));
    return missing.length ? [`${env} doesn't read ${missing.join(", ")}`] : [];
  });
}

/** Why the variables must stay for now: the newest production release, or main, still reads them. */
function releaseGaps(gh, repo) {
  const gaps = [];
  const readsAt = (ref, what) => {
    const f = gh(["api", `repos/${repo}/contents/${DEPLOY}?ref=${ref}`, "-H", "Accept: application/vnd.github.raw+json"]);
    if (f.status !== 0) return gaps.push(`${what}: its deploy.yml can't be read${httpStatus(f.stderr)}`);
    for (const g of unreadSecrets(f.stdout)) gaps.push(`${what}: ${g} from the secrets, so the variables stay`);
  };
  readsAt("main", "main");
  // A run counts only if its production job itself passed; the newest such run is what production runs.
  const runs = gh(["api", `repos/${repo}/actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=30`, "--jq", "[.workflow_runs[] | {id, head_sha}]"]);
  const list = runs.status === 0 ? parseJson(runs.stdout) : undefined;
  if (!Array.isArray(list)) return [...gaps, `the deploy runs can't be read${httpStatus(runs.stderr)}`];
  for (const r of list) {
    const j = gh(["api", `repos/${repo}/actions/runs/${r.id}/jobs?per_page=100`, "--jq", '[.jobs[] | select(.name == "production") | .conclusion]']);
    const done = j.status === 0 ? parseJson(j.stdout) : undefined;
    if (!Array.isArray(done)) return [...gaps, `a deploy run's jobs can't be read${httpStatus(j.stderr)}`];
    if (!done.includes("success")) continue;
    readsAt(r.head_sha, `production's newest release (${String(r.head_sha).slice(0, 12)})`);
    return gaps;
  }
  return [...gaps, "no successful production release was found among main's last 30 deploy runs, so the variables stay"];
}

/**
 * The whole run with its outside world passed in (tests give fakes):
 * gh(args, input?) -> { status, stdout, stderr }; files: { exists, folder,
 * inCheckout, ownerOnly, read, create } on a path; loaderBuilt: Fugue's WASM
 * is there. Returns { code, lines }; lines never hold a value.
 */
export function runPrivateConfig({ argv, gh, files, loaderBuilt, repo: defaultRepo }) {
  const args = parseArgs(argv);
  if (args.usage) return { code: 2, lines: [args.usage] };
  const { mode, file } = args;
  const repo = args.repo ?? defaultRepo;
  const after = { first: "no file was made and nothing was stored", store: "nothing was stored", check: "nothing was changed", remove: "no variable was removed" }[mode];
  const refuse = (gaps) => ({ code: 1, lines: [say(`${gaps.length} gap(s); ${after}:`), ...gaps.map((g) => `- ${g}`)] });

  const gaps = [];
  if (!loaderBuilt) gaps.push("Fugue's config loader isn't built (development/scripts/check.sh --only fetch --only tools --only edge-wasm)");
  // The file.
  let doc;
  if (files.inCheckout(file)) gaps.push("the file's folder is inside a git checkout (a folder above it holds .git), where it could be committed: keep it somewhere no repository covers");
  else if (mode === "first") {
    if (files.exists(file)) gaps.push("something is already at that path; --first only makes a new file. To store the settings in it, run this without --first");
    else if (!files.folder(file)) gaps.push("the folder for the file isn't there; make it first");
  } else if (!files.exists(file)) gaps.push("there is no file at that path. If you never made one, make it with --first. If it is lost, write it again: deploy.md, \"The private settings\", shows its shape");
  else if (!files.ownerOnly(file)) gaps.push("the file must be a plain file that is yours and that no one else can read (chmod 600)");
  else {
    try {
      doc = parseJson(files.read(file));
      gaps.push(...shapeGaps(doc));
    } catch {
      gaps.push("the file can't be read");
    }
  }
  const shaped = gaps.length === 0;
  // GitHub.
  let github = {};
  if (!repo || !REPO.test(repo)) gaps.push("the repository isn't known: pass --repo <owner/name>, or run this inside the repository's clone");
  else if (gh(["api", "user", "--jq", ".login"]).status !== 0) gaps.push("gh isn't logged in, or can't reach GitHub (run gh auth login with your own account)");
  else {
    const push = gh(["api", `repos/${repo}`, "--jq", ".permissions.push"]);
    if (push.status !== 0) gaps.push(`${repo} can't be read with this login${httpStatus(push.stderr)}`);
    else if (push.stdout.trim() !== "true") gaps.push("this login can't write the repository's secrets and variables: use your own account");
    github = readEnvironments(gh, repo, gaps);
  }
  const readable = ENVIRONMENTS.every((e) => github[e] !== undefined);

  if (mode === "first") {
    if (!readable) return refuse(gaps);
    const stored = ENVIRONMENTS.flatMap((e) => PRIVATE_CONFIG.filter((n) => github[e].secrets.has(n)).map((n) => `${e}: ${n}`));
    if (stored.length) return refuse([...gaps, `already stored as secrets (${stored.join("; ")}), so a file was made before: pass that file without --first. The variables may hold older values`]);
    doc = { copied: {} };
    for (const part of Object.keys(PARTS)) {
      doc[part] = {};
      doc.copied[part] = {};
      for (const n of PRIVATE_CONFIG) {
        const raw = github[part].variables.get(n);
        const v = raw === undefined ? undefined : parseJson(raw);
        if (raw === undefined) gaps.push(`${part}: the variable ${n} isn't set`);
        else if (!isObject(v)) gaps.push(`${part}: the variable ${n} isn't a JSON object`);
        else {
          doc[part][n] = v;
          doc.copied[part][n] = digest(spelledText(raw));
        }
      }
    }
    for (const n of PRIVATE_CONFIG) {
      const [plan, production] = ["production-plan", "production"].map((e) => github[e].variables.get(n));
      if (plan !== undefined && production !== undefined && spelledText(plan) !== spelledText(production)) gaps.push(`production-plan: the variable ${n} differs from production's; run the bootstrap, which copies production's`);
    }
    if (gaps.length) return refuse(gaps);
    const bad = valueGaps(doc, github);
    if (bad.length) return refuse(bad);
    const { copied, ...parts } = doc;
    if (!files.create(file, `${JSON.stringify({ ...parts, copied }, null, 2)}\n`)) return refuse(["the file can't be written there"]);
    return { code: 0, lines: [say("made the file from today's variables, readable only by you. Nothing was stored"), say("next: read it, change any number there and nowhere else, then run this again without --first")] };
  }

  if (!shaped || !readable) return refuse(gaps);
  gaps.push(...valueGaps(doc, github));
  const changed = args.fileWins ? [] : handChanged(doc, github);
  if (changed.length) {
    gaps.push(...changed.map(({ env, n }) => `${env}: the variable ${n} was changed by hand: it is neither the file's value nor the one the file was made from`));
    gaps.push("for each of those: put the variable's value in the file, or run this again with --file-wins to keep the file's. Leave the variable as it is either way");
  }
  if (mode === "remove") {
    for (const env of ENVIRONMENTS) {
      const missing = PRIVATE_CONFIG.filter((n) => !github[env].secrets.has(n));
      if (missing.length) gaps.push(`${env}: not stored as secrets yet: ${missing.join(", ")}`);
    }
    if (repo && REPO.test(repo)) gaps.push(...releaseGaps(gh, repo));
  }
  const state = () =>
    ENVIRONMENTS.map((env) => {
      const { secrets, variables } = github[env];
      const [both, secret, variable, neither] = [[true, true], [true, false], [false, true], [false, false]].map(([s, v]) => PRIVATE_CONFIG.filter((n) => secrets.has(n) === s && variables.has(n) === v));
      return say(`${env}: ${[["stored as secrets", secret], ["still variables only", variable], ["both (the variable is the old copy)", both], ["neither", neither]].filter(([, l]) => l.length).map(([w, l]) => `${w}: ${l.join(", ")}`).join("; ")}`);
    });
  if (mode === "check") {
    if (gaps.length) return { code: 1, lines: [...refuse(gaps).lines, ...state()] };
    return { code: 0, lines: [say("the file is sound; nothing was changed"), ...state()] };
  }
  if (gaps.length) return refuse(gaps);

  // The writes, one at a time, stopping at the first that fails: the same call again finishes the job.
  const lines = [say(`${repo}: ${mode === "store" ? "storing the settings" : "removing the old variables"}`)];
  for (const env of ENVIRONMENTS) {
    const names = mode === "store" ? PRIVATE_CONFIG : PRIVATE_CONFIG.filter((n) => github[env].variables.has(n));
    for (const n of names) {
      const r = mode === "store" ? gh(["secret", "set", n, "--repo", repo, "--env", env], JSON.stringify(doc[partOf(env)][n])) : gh(["variable", "delete", n, "--repo", repo, "--env", env]);
      if (r.status !== 0) return { code: 1, lines: [...lines, say(`${env}: ${n} couldn't be ${mode === "store" ? "stored" : "removed"}${httpStatus(r.stderr)}; stopped there. Run the same call again: it does the rest`)] };
    }
    lines.push(say(names.length === 0 ? `${env}: no old variable is left` : `${env}: ${mode === "store" ? "stored" : "removed the variables"} ${names.join(", ")}`));
  }
  if (mode === "store") lines.push(say(`${TAKES_EFFECT}. Keep the file: GitHub never shows a secret again`));
  return { code: 0, lines };
}

/** The disk, for the command itself. */
export function disk(root) {
  const there = (f) => {
    try {
      // lstat: a link to nothing is something at that path.
      lstatSync(f);
      return true;
    } catch (e) {
      return e.code !== "ENOENT";
    }
  };
  return {
    exists: there,
    folder: (f) => {
      try {
        return statSync(dirname(resolve(f))).isDirectory();
      } catch {
        return false;
      }
    },
    inCheckout: (f) => insideCheckout(f, root),
    ownerOnly: (f) => {
      try {
        const s = statSync(f);
        return s.isFile() && (s.mode & 0o077) === 0 && s.uid === process.getuid();
      } catch {
        return false;
      }
    },
    read: (f) => readFileSync(f, "utf8"),
    // Whole or not at all: written beside it under another name, then linked into place, which fails if anything has the name.
    create: (f, text) => {
      const tmp = `${f}.${randomBytes(6).toString("hex")}.tmp`;
      try {
        writeFileSync(tmp, text, { flag: "wx", mode: 0o600 });
        linkSync(tmp, f);
        return true;
      } catch {
        return false;
      } finally {
        if (there(tmp)) unlinkSync(tmp);
      }
    },
  };
}

if (import.meta.main) {
  const gh = (args, input) => {
    const r = spawnSync("gh", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
    return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  };
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const loaderBuilt = disk(root).exists(new URL("../../../../edge/packages/fugue/wasm/fugue_wasm_bg.wasm", import.meta.url));
  const r = runPrivateConfig({ argv: process.argv.slice(2), gh, files: disk(root), loaderBuilt, repo: process.env.GITHUB_REPOSITORY || repoFromGit() });
  for (const l of r.lines) (r.code === 0 ? console.log : console.error)(l);
  process.exit(r.code);
}
