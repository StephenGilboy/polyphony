#!/usr/bin/env node
// Starts a new Motif from this template (MOT-0001):
//
//   node development/templates/motif/new-motif.mjs <motif id> [--into <dir>]
//
// The id is a Motif id (D-17: `[a-z][a-z0-9_]*`, not `cadence`). It copies
// worker/ to edge/workers/motif-<id with _ as ->, or to --into, and fills the
// placeholders:
//   __motif__       the id                 (long_term)
//   __Motif__       the id in PascalCase   (LongTerm)
//   __MOTIF__       the id in upper case   (LONG_TERM, as in MOTIF_LONG_TERM)
//   __motif-name__  the id with - for _    (long-term, the Worker's component name)
// It refuses a target that already exists. Then: pnpm install in edge/, and
// read this folder's README.
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MOTIF_RE = /^[a-z][a-z0-9_]*$/;
const COMPONENT_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export function namesFor(id) {
  if (typeof id !== "string" || !MOTIF_RE.test(id)) throw new Error(`${JSON.stringify(id)} is not a Motif id (D-17: [a-z][a-z0-9_]*)`);
  if (id === "cadence") throw new Error("cadence is reserved: it is not a Motif");
  const name = id.replaceAll("_", "-");
  if (!COMPONENT_RE.test(name)) throw new Error(`${JSON.stringify(id)} gives the component name ${name}, which is not one (${COMPONENT_RE.source})`);
  const pascal = id
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
  return { __motif__: id, __Motif__: pascal, __MOTIF__: id.toUpperCase(), "__motif-name__": name };
}

function fill(text, names) {
  let out = text;
  for (const [k, v] of Object.entries(names)) out = out.replaceAll(k, v);
  return out;
}

function walk(dir) {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Renders the template for `id` into `target`; returns the files written. */
export function render(id, target) {
  const names = namesFor(id);
  if (existsSync(target)) throw new Error(`${target} already exists`);
  const template = join(dirname(fileURLToPath(import.meta.url)), "worker");
  cpSync(template, target, { recursive: true, errorOnExist: true, force: false });
  const files = walk(target);
  for (const f of files) writeFileSync(f, fill(readFileSync(f, "utf8"), names));
  return files;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const id = args[0];
  const at = args.indexOf("--into");
  try {
    const names = namesFor(id);
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
    const target = at >= 0 && args[at + 1] ? resolve(args[at + 1]) : join(root, "edge", "workers", `motif-${names["__motif-name__"]}`);
    render(id, target);
    console.log(`made ${target}; next: pnpm install in edge/, then development/templates/motif/README.md`);
  } catch (e) {
    console.error(`new-motif: ${e.message}`);
    process.exit(1);
  }
}
