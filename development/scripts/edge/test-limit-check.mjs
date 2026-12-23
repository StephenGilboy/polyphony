#!/usr/bin/env node
// The test limit check (FU-940): every test project that runs in workerd sets
// a time limit of 20 s or more. CI runs every package's tests at once, and a
// project's first test also pays workerd's cold start, so Vitest's 5 s default
// fails there with nothing wrong (FU-454, FU-500).
//
// It reads every script file in edge/ that imports the Workers test plugin,
// whatever its name or folder. It reads them as text and never loads them:
// loading Cadence's or the backup Worker's settings builds other Workers. So
// the limit has to be written where the check can see it: a project is an
// object with `plugins: [cloudflareTest(...)]` and, beside it,
// `test: { testTimeout: <number> }`. A cloudflareTest(...) call in any other
// shape is refused. An object that spreads another one in beside a
// `test: { ... }` needs the limit there too, because one replaces the other.
//
// It checks nothing else, so a project reused another way can lose its limit
// unseen: `{ plugins: base.plugins, test: { ... } }`, `{ ...base, test }`,
// Object.assign, mergeConfig, or a file that changes a project it imports.
//
// The Motif template needs no run of its own: Echo's template test holds its
// file equal to Echo's.
//
// Usage: test-limit-check.mjs <edge dir>
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const MIN_MS = 20_000;
const SCRIPT = /\.[cm]?[jt]sx?$/i;
const PLUGIN = /["'`]@cloudflare\/vitest-plugin["'`]/;

/** `text` with comments and the insides of strings blanked, every position and line kept. */
function code(text) {
  const token = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`|\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/(?=[\w]*\s*[.,;)\]])/g;
  return text.replace(token, (t) => t.replace(/[^\n]/g, " "));
}

/** The position of the bracket that opens what `at` is in, or -1. */
function opener(src, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (")]}".includes(src[i])) depth++;
    else if ("([{".includes(src[i]) && depth-- === 0) return i;
  }
  return -1;
}

/** The position of the last value of `key:` written directly in the object that opens at `open`, or undefined if there is none or something is spread in after it. */
function own(src, open, key) {
  const found = [];
  let depth = 0;
  for (let i = open + 1; i < src.length; i++) {
    if ("([{".includes(src[i])) depth++;
    else if (")]}".includes(src[i]) && depth-- === 0) break;
    if (depth > 0 || !/[{,\s]/.test(src[i - 1])) continue;
    if (src.startsWith("...", i)) found.push(undefined);
    const m = new RegExp(`^${key}\\s*:\\s*`).exec(src.slice(i, i + 200));
    if (m) found.push(i + m[0].length);
  }
  return found.at(-1);
}

/** Whether the object that opens at `open` has its own `test: { ... }` with a number of 20 s or more in it. */
function limited(src, open) {
  const test = own(src, open, "test");
  const limit = test !== undefined && src[test] === "{" ? own(src, test, "testTimeout") : undefined;
  const ms = limit === undefined ? undefined : /^(\d[\d_]*)\s*[,}]/.exec(src.slice(limit))?.[1];
  return ms !== undefined && Number(ms.replaceAll("_", "")) >= MIN_MS;
}

/** What is wrong with one file that imports the plugin, as [position, message] pairs. */
function problemsIn(text) {
  const src = code(text);
  const calls = [...src.matchAll(/\bcloudflareTest\s*\(/g)].map((m) => m.index);
  if (calls.length === 0) return [[text.search(PLUGIN), "imports the Workers test plugin without calling cloudflareTest(...) by that name, so its time limit can't be checked"]];
  const projects = calls.flatMap((at) => {
    const list = opener(src, at);
    const project = list < 0 ? -1 : opener(src, list);
    if (src[list] !== "[" || src[project] !== "{" || own(src, project, "plugins") !== list) {
      return [[at, "write this project as { plugins: [cloudflareTest(...)], test: { ..., testTimeout: 20_000 } }, so its time limit can be checked"]];
    }
    if (limited(src, project)) return [];
    return [[at, `this project runs in workerd and needs testTimeout: ${MIN_MS / 1000}_000 or more, as a number in its own test: { ... }`]];
  });
  const spreads = [...src.matchAll(/\.\.\./g)].flatMap(({ index: at }) => {
    const open = opener(src, at);
    // Spreads are blanked for this question only: a `test` before one counts too.
    const hasTest = src[open] === "{" && own(src.replaceAll("...", "   "), open, "test") !== undefined;
    if (!hasTest || limited(src, open)) return [];
    return [[at, `this object's own test: { ... } replaces the one spread in, or is replaced by it, so it needs testTimeout: ${MIN_MS / 1000}_000 or more after the spread`]];
  });
  return [...projects, ...spreads];
}

/** Every script file under `dir`, but not in node_modules or a hidden folder (where Echo's template test renders its copy). */
function scripts(dir) {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => {
    if (e.isDirectory()) return e.name === "node_modules" || e.name.startsWith(".") ? [] : scripts(join(dir, e.name));
    return e.isFile() && SCRIPT.test(e.name) ? [join(dir, e.name)] : [];
  });
}

const edge = process.argv[2];
if (edge === undefined || !existsSync(join(edge, "workers"))) {
  console.error("usage: test-limit-check.mjs <edge dir> (a directory with workers/ in it)");
  process.exit(2);
}
const problems = [];
let checked = 0;
for (const file of scripts(edge)) {
  const text = readFileSync(file, "utf8");
  if (!PLUGIN.test(text)) continue;
  checked++;
  for (const [at, message] of problemsIn(text)) problems.push(`${relative(edge, file)}:${text.slice(0, at).split("\n").length}: ${message}`);
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`test limit check: ${checked} files set up workerd projects, each with ${MIN_MS / 1000} s or more`);
