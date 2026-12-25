#!/usr/bin/env node
// REP-0007 PR 1: the Owner's one step for Repertoire's Library config. A
// GitHub secret can't be read back, so this script judges the config from a
// file on the Owner's machine and sets the environment's
// POLYPHONY_REPERTOIRE_CONFIG secret itself, only when nothing is wrong.
// staging's (REP-0007) and production's (REP-0010, D-400).
//
// Pre-flight first, read-only, every gap in one list: gh found and logged
// in, the repository known, the environment there, POLYPHONY_CONTENT_LICENCE
// readable in it (the deploy composes the config's content_licence from it),
// the file outside every git checkout, this repository's or another's (it
// holds private terms, so it must not be one `git add` from a commit) and
// readable, Repertoire's loader built. Then the config, composed exactly
// as the deploy composes it and judged by the same
// readRepertoireConfig (Repertoire's own loader, staging's seed vocabulary,
// production's need for private terms). A term under three characters gets a
// warning, by position. A number that is a constant now (D-451) gets a note, by
// name: nothing reads it, and it is stored as it is, since code from before
// needs it. Every problem names a member and a rule, never a value; the
// value goes to `gh secret set` on stdin only, never in an argument or a
// line printed. --check judges and sets nothing.
// Exit 0 when sound (and set, without --check), 1 on any gap, 2 on usage.
// Usage: repertoire-config-set.mjs <environment> <file> [--check] [--repo <owner/name>]
import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { REPERTOIRE_CONFIG_ENVIRONMENTS, REPERTOIRE_CONFIG_VAR, REPERTOIRE_SOURCES, readRepertoireConfig, shortPrivateTerms, unreadMembers } from "../../environments/lib/repertoire.mjs";

export const USAGE = "usage: repertoire-config-set.sh <staging|production> <file> [--check] [--repo <owner/name>]";
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** argv -> { env, file, check, repo } or { usage: message }. */
export function parseArgs(argv) {
  const out = { check: false, repo: undefined };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") out.check = true;
    else if (a === "--repo") {
      out.repo = argv[++i];
      if (!out.repo) return { usage: USAGE };
    } else if (a.startsWith("--")) return { usage: USAGE };
    else pos.push(a);
  }
  if (pos.length !== 2) return { usage: USAGE };
  [out.env, out.file] = pos;
  if (!REPERTOIRE_CONFIG_ENVIRONMENTS.includes(out.env)) return { usage: USAGE };
  return out;
}

/** Whether dir holds a .git entry: a folder in a clone, a file in a worktree. One that can't be looked at counts as there. */
function holdsGit(dir) {
  try {
    lstatSync(join(dir, ".git"));
    return true;
  } catch (e) {
    return e.code !== "ENOENT";
  }
}

/**
 * Whether file, symlinks followed, is somewhere it could be committed: under
 * root (this script's own checkout), or under any folder that holds a .git
 * entry, so in any clone or worktree of any repository. It asks the disk, not
 * git, so a git that fails can't let a file through. realpathSync.native
 * gives the name as the disk spells it, since a Mac's paths ignore case. For
 * a file that isn't there (one private-config.sh is about to make, or a link
 * to nothing) it asks about the folder. A folder that isn't there either is
 * false: reading or making the file fails next, and says so.
 */
export function insideCheckout(file, root) {
  let folder;
  try {
    folder = dirname(realpathSync.native(file));
  } catch {
    try {
      folder = realpathSync.native(dirname(resolve(file)));
    } catch {
      return false;
    }
  }
  const own = realpathSync.native(root);
  for (let dir = folder; ; dir = dirname(dir)) {
    if (dir === own || holdsGit(dir)) return true;
    if (dir === dirname(dir)) return false;
  }
}

/**
 * The whole run with its outside world passed in (tests give fakes):
 * gh(args, input?) -> { status, stdout, stderr }; readFile(path) -> text
 * (throws when unreadable); inCheckout(path) -> whether it is inside a
 * git checkout; loaderBuilt: Repertoire's WASM is there; repo:
 * the default repository, or undefined. Returns { code, lines }; lines are
 * what to print, never a value.
 */
export function runSet({ argv, gh, readFile, inCheckout, loaderBuilt, repo: defaultRepo }) {
  const args = parseArgs(argv);
  if (args.usage) return { code: 2, lines: [args.usage] };
  const { env, file, check } = args;
  const repo = args.repo ?? defaultRepo;
  const gaps = [];
  // Pre-flight, read-only: everything the step needs, all at once.
  if (!repo || !REPO.test(repo)) gaps.push("the repository isn't known: pass --repo <owner/name>, or run this inside the repository's clone");
  const login = gh(["api", "user", "--jq", ".login"]);
  const ghOk = login.status === 0;
  if (!ghOk) gaps.push("gh isn't logged in, or can't reach GitHub (run gh auth login with your own account)");
  let licence;
  if (ghOk && repo && REPO.test(repo)) {
    const e = gh(["api", `repos/${repo}/environments/${env}`, "--jq", ".name"]);
    if (e.status !== 0) gaps.push(`the ${env} environment can't be read in ${repo} (it is missing, or your login can't read it)${httpStatus(e.stderr)}`);
    else {
      for (const [k, name] of Object.entries(REPERTOIRE_SOURCES)) {
        const r = gh(["api", `repos/${repo}/environments/${env}/variables/${name}`, "--jq", ".value"]);
        if (r.status === 0 && r.stdout.replace(/\n$/, "") !== "") {
          if (k === "contentLicence") licence = r.stdout.replace(/\n$/, "");
        } else gaps.push(`${env}: ${name} ${/HTTP 404/.test(String(r.stderr ?? "")) ? "is not set (run the bootstrap with it in your config)" : `can't be read with this login${httpStatus(r.stderr)}`}`);
      }
    }
  }
  let text;
  if (inCheckout(file)) gaps.push(`the config file is inside a git checkout (a folder above it holds .git), where it could be committed; move it somewhere no repository covers (${file})`);
  else {
    try {
      text = readFile(file);
    } catch {
      gaps.push(`the config file can't be read (${file})`);
    }
  }
  if (!loaderBuilt) gaps.push("Repertoire's config loader isn't built (development/scripts/check.sh --only fetch --only tools --only edge-wasm)");
  if (gaps.length) return report(gaps, "nothing was set");
  // The deploy composes content_licence in, so the check composes it here too.
  const raw = text.replace(/\r?\n$/, "");
  const r = readRepertoireConfig(raw, { contentLicence: licence }, env);
  const notes = unreadMembers(raw).map((name) => `repertoire-config-set: note: ${name}: nothing reads it; the number is in Repertoire's code now (D-451). Take it out once you no longer expect to roll back past that change (development/runbooks/deploy.md)`);
  if (!r.ok) {
    const refused = report(r.reasons.map((g) => `${env}: ${g}`), "nothing was set");
    return { ...refused, lines: [...refused.lines, ...notes] };
  }
  const warnings = shortPrivateTerms(raw).map((i) => `repertoire-config-set: warning: private_terms[${i}] is under three characters; it would refuse most Lessons and turn every match in the deploy's log into ***. Prefer whole names`).concat(notes);
  if (check) return { code: 0, lines: [...warnings, `repertoire-config-set: ${env}'s Library config is sound (--check: nothing set)`] };
  // Stored as one line: the deploy (like GitHub's runner) masks each line of a secret, so an indented file
  // would mask every `{` and `}` in the deploy's log (code review round 1). Judged sound above, so it parses.
  const s = gh(["secret", "set", REPERTOIRE_CONFIG_VAR, "--repo", repo, "--env", env], JSON.stringify(JSON.parse(raw)));
  if (s.status !== 0) return report([`gh secret set ${REPERTOIRE_CONFIG_VAR} --env ${env} failed${httpStatus(s.stderr)}`], "it may not be set; run this again");
  return { code: 0, lines: [...warnings, `repertoire-config-set: ${env}'s Library config is sound; ${REPERTOIRE_CONFIG_VAR} is set in ${env}`] };
}

/** gh's HTTP status alone (never the rest of its stderr, which could echo input): " (HTTP 403)", or "". */
export function httpStatus(stderr) {
  const m = /HTTP (\d{3})/.exec(String(stderr ?? ""));
  return m ? ` (HTTP ${m[1]})` : "";
}

function report(gaps, after) {
  return { code: 1, lines: [`repertoire-config-set: ${gaps.length} gap(s); ${after}:`, ...gaps.map((g) => `- ${g}`)] };
}

/** The repository this clone's origin names, or undefined. */
export function repoFromGit() {
  try {
    const url = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const m = url.match(/github\.com[:/]([^/]+\/[^/.]+?)(\.git)?$/) ?? url.match(/\/git\/([^/]+\/[^/]+?)(\.git)?$/);
    return m?.[1];
  } catch {
    return undefined;
  }
}

if (import.meta.main) {
  const gh = (args, input) => {
    const r = spawnSync("gh", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  };
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const loaderBuilt = (() => {
    try {
      readFileSync(new URL("../../../../edge/packages/repertoire/wasm/repertoire_wasm_bg.wasm", import.meta.url));
      return true;
    } catch {
      return false;
    }
  })();
  const r = runSet({ argv: process.argv.slice(2), gh, readFile: (f) => readFileSync(f, "utf8"), inCheckout: (f) => insideCheckout(f, root), loaderBuilt, repo: process.env.GITHUB_REPOSITORY || repoFromGit() });
  for (const l of r.lines) (r.code === 0 ? console.log : console.error)(l);
  process.exit(r.code);
}
