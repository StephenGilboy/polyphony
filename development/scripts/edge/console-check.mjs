#!/usr/bin/env node
// The console check (OPS-0004, D-305): code that runs on Cloudflare logs only
// through the shared logger (edge/packages/logging), so no file under any
// edge/workers/*/src or edge/packages/*/src may name `console` at all (a
// call, an alias or a bracket read), except the exact files in ALLOWED: the
// logger itself, and Cadence's and Fermata's own loggers until OPS-0004 PR 4
// moves them. An allowed file that is gone or no longer names `console`
// fails too, so the list only shrinks, and PR 4 leaves only the logger.
// Usage: console-check.mjs <edge dir>     check the tree
//        console-check.mjs --allowed      print ALLOWED, one path a line
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** Paths relative to edge/. The logger stays; the rest go in OPS-0004 PR 4. */
const ALLOWED = [
  "packages/logging/src/index.ts",
  "workers/cadence/src/shell/log.ts",
  "workers/fermata/src/shell/oauth/log.ts",
  "workers/fermata/src/shell/startup.ts",
];
const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;
const CONSOLE = /\bconsole\b/;

function sources(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) out.push(...sources(p));
    else if (SOURCE.test(name)) out.push(p);
  }
  return out;
}

function isDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

if (process.argv[2] === "--allowed") {
  console.log(ALLOWED.join("\n"));
  process.exit(0);
}
const edge = process.argv[2];
if (edge === undefined) {
  console.error("usage: console-check.mjs <edge dir> | --allowed");
  process.exit(2);
}
const problems = [];
const named = new Set();
for (const kind of ["workers", "packages"]) {
  const top = join(edge, kind);
  if (!isDir(top)) continue;
  for (const unit of readdirSync(top).sort()) {
    const src = join(top, unit, "src");
    if (!isDir(src)) continue;
    for (const file of sources(src)) {
      const rel = relative(edge, file).split(sep).join("/");
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (!CONSOLE.test(line)) return;
          named.add(rel);
          if (!ALLOWED.includes(rel)) problems.push(`${rel}:${i + 1}: console is not allowed here; log through @polyphony/logging`);
        });
    }
  }
}
for (const rel of ALLOWED) {
  if (!named.has(rel)) problems.push(`${rel} is allowed console but is gone or no longer names it: take it off ALLOWED in console-check.mjs`);
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`console check: only ${ALLOWED.join(", ")} name console`);
