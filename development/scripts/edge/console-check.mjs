#!/usr/bin/env node
// The console check (OPS-0004, D-305): a Worker logs only through the
// shared logger (edge/packages/logging), so no file under any
// edge/workers/*/src may name `console` at all (a call, an alias or a
// bracket read). Workers still on their own loggers are listed in EXEMPT
// until OPS-0004 PR 4 moves them; an exempt Worker that no longer names
// `console` fails too, so the list only shrinks, and PR 4 empties it.
// Usage: console-check.mjs <edge dir>
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** Cadence and Fermata move onto the logger in OPS-0004 PR 4. */
const EXEMPT = ["cadence", "fermata"];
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

const edge = process.argv[2];
if (edge === undefined) {
  console.error("usage: console-check.mjs <edge dir>");
  process.exit(2);
}
const workersDir = join(edge, "workers");
const problems = [];
for (const worker of readdirSync(workersDir).sort()) {
  const src = join(workersDir, worker, "src");
  const hits = [];
  try {
    if (!statSync(src).isDirectory()) continue;
  } catch {
    continue;
  }
  for (const file of sources(src)) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (CONSOLE.test(line)) hits.push(`${relative(edge, file)}:${i + 1}`);
      });
  }
  if (EXEMPT.includes(worker)) {
    if (hits.length === 0) problems.push(`${worker} no longer names console: take it off the exemption list in console-check.mjs`);
  } else for (const h of hits) problems.push(`${h}: console is not allowed in a Worker; log through @polyphony/logging`);
}
for (const name of EXEMPT) {
  try {
    statSync(join(workersDir, name, "src"));
  } catch {
    problems.push(`${name} is on the exemption list but has no src: take it off`);
  }
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`console check: no Worker names console (exempt until OPS-0004 PR 4: ${EXEMPT.join(", ") || "none"})`);
