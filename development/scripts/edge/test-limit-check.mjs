#!/usr/bin/env node
// The test limit check (FU-940): every test project that runs in workerd sets
// a time limit of 20 s or more. CI runs every package's tests at once, and a
// project's first test also pays workerd's cold start, so Vitest's 5 s default
// fails there with nothing wrong (FU-454, FU-500).
//
// It reads the settings files as text and never loads them: loading Cadence's
// or the backup Worker's builds other Workers. So the limit has to be written
// where the check can see it: a project is an object with
// `plugins: [cloudflareTest(...)]` and, beside it, `test: { testTimeout: <number> }`.
// Any other shape is refused rather than passed. The Motif template needs no
// run of its own: Echo's template test holds its file equal to Echo's.
// Usage: test-limit-check.mjs <edge dir>
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const MIN_MS = 20_000;
const SETTINGS = /^(?:vitest|vite)\.[\w.-]*[cm]?[jt]s$/;
const PLUGIN = "@cloudflare/vitest-plugin";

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

/** The value of each `key:` written directly in the object that opens at `open`, with nothing spread in after it. */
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

/** What is wrong with one settings file, as [position, message] pairs. */
function problemsIn(text) {
  const src = code(text);
  const calls = [...src.matchAll(/\bcloudflareTest\s*\(/g)].map((m) => m.index);
  if (calls.length === 0) return text.includes(PLUGIN) ? [[text.indexOf(PLUGIN), `uses ${PLUGIN} without calling cloudflareTest(...) by that name, so its time limit can't be checked`]] : [];
  return calls.flatMap((at) => {
    const list = opener(src, at);
    const project = list < 0 ? -1 : opener(src, list);
    if (src[list] !== "[" || src[project] !== "{" || own(src, project, "plugins") !== list) {
      return [[at, "write this project as { plugins: [cloudflareTest(...)], test: { ..., testTimeout: 20_000 } }, so its time limit can be checked"]];
    }
    const test = own(src, project, "test");
    const limit = test !== undefined && src[test] === "{" ? own(src, test, "testTimeout") : undefined;
    const ms = limit === undefined ? undefined : /^(\d[\d_]*)\s*[,}]/.exec(src.slice(limit))?.[1];
    if (ms !== undefined && Number(ms.replaceAll("_", "")) >= MIN_MS) return [];
    return [[at, `this project runs in workerd and needs testTimeout: ${MIN_MS / 1000}_000 or more, as a number in its own test: { ... }`]];
  });
}

const isDir = (p) => existsSync(p) && statSync(p).isDirectory();

const edge = process.argv[2];
if (edge === undefined || !isDir(join(edge, "workers"))) {
  console.error("usage: test-limit-check.mjs <edge dir> (a directory with workers/ in it)");
  process.exit(2);
}
const units = ["workers", "packages"].flatMap((kind) => (isDir(join(edge, kind)) ? readdirSync(join(edge, kind)).sort().map((u) => join(edge, kind, u)) : []));
const problems = [];
let checked = 0;
for (const dir of [edge, ...units].filter(isDir)) {
  for (const name of readdirSync(dir).filter((n) => SETTINGS.test(n)).sort()) {
    const file = join(dir, name);
    const text = readFileSync(file, "utf8");
    checked++;
    for (const [at, message] of problemsIn(text)) problems.push(`${relative(edge, file)}:${text.slice(0, at).split("\n").length}: ${message}`);
  }
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`test limit check: ${checked} settings files, every workerd project has ${MIN_MS / 1000} s or more`);
