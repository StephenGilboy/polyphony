// Generates src/generated/*.ts from repertoire-core's and repertoire-wasm's JSON
// Schemas (REP-0002, as FUG-0002 and ANT-0002 do; development.md: no hand-written wire types). `--check`
// writes nothing and fails if any generated file differs, is missing or is
// extra, or doesn't export its root type under its pinned name: the gate's
// edge-gen step. To refresh after a schema change: `pnpm run gen`.
//
// Each file's root type is named from its file name (`lessons_answer.schema.json`
// gives `LessonsAnswer`), whatever its title.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { compile } from "json-schema-to-typescript";

const pkg = join(import.meta.dirname, "..");
const root = join(pkg, "..", "..", "..");
const out = join(pkg, "src", "generated");
const sources = [join(root, "crates", "repertoire-core", "schema"), join(root, "crates", "repertoire-wasm", "schema")];
const check = process.argv.includes("--check");

function pascal(name) {
  return name
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
}

const files = new Map();
const roots = new Map();
for (const dir of sources) {
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".schema.json")).sort()) {
    const schema = JSON.parse(readFileSync(join(dir, f), "utf8"));
    const rel = join(dir, f).slice(root.length + 1);
    const stem = basename(f, ".schema.json");
    const name = pascal(stem);
    if (files.has(`${stem}.ts`)) throw new Error(`two schemas named ${stem}`);
    schema.title = name;
    const ts = await compile(schema, name, {
      bannerComment: `// Generated from ${rel} by scripts/gen.mjs. Do not edit: run \`pnpm run gen\`.`,
      additionalProperties: false,
      declareExternallyReferenced: true,
      format: true,
    });
    files.set(`${stem}.ts`, ts);
    roots.set(`${stem}.ts`, name);
  }
}

const problems = [];
for (const [name, ts] of files) {
  const rootName = roots.get(name);
  if (!new RegExp(`^export (type|interface) ${rootName}\\b`, "m").test(ts)) {
    problems.push(`${name} does not export its root type ${rootName}`);
  }
  const path = join(out, name);
  let committed;
  try {
    committed = readFileSync(path, "utf8");
  } catch {
    committed = undefined;
  }
  if (committed === ts) continue;
  if (check) problems.push(`${name} ${committed === undefined ? "is missing" : "differs from what the schemas generate"}`);
  else writeFileSync(path, ts);
}
for (const name of readdirSync(out)) {
  if (!files.has(name)) problems.push(`${name} is not generated from any schema; remove it`);
}
if (problems.length > 0) {
  console.error(`${problems.join("\n")}\nin edge/packages/repertoire/src/generated; to refresh: pnpm run gen`);
  process.exit(1);
}
console.log(`${files.size} generated files ${check ? "match their schemas" : "written"}`);
