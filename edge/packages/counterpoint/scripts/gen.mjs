// Generates src/generated/*.ts from Counterpoint's JSON Schemas (CTR-0003;
// development.md: no hand-written wire types). `--check` writes nothing and
// fails if any generated file differs, is missing or is extra: the gate's
// edge-gen step. To refresh after a schema change: `pnpm run gen`.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { compile } from "json-schema-to-typescript";

const pkg = join(import.meta.dirname, "..");
const root = join(pkg, "..", "..", "..");
const out = join(pkg, "src", "generated");
const sources = [join(root, "crates", "counterpoint", "schema"), join(root, "crates", "counterpoint-wasm", "schema")];
const check = process.argv.includes("--check");

const files = new Map();
for (const dir of sources) {
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".schema.json")).sort()) {
    const schema = JSON.parse(readFileSync(join(dir, f), "utf8"));
    const rel = join(dir, f).slice(root.length + 1);
    const ts = await compile(schema, schema.title, {
      bannerComment: `// Generated from ${rel} by scripts/gen.mjs. Do not edit: run \`pnpm run gen\`.`,
      additionalProperties: false,
      declareExternallyReferenced: true,
      format: true,
    });
    files.set(`${basename(f, ".schema.json")}.ts`, ts);
  }
}

const problems = [];
for (const [name, ts] of files) {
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
  console.error(`${problems.join("\n")}\nin edge/packages/counterpoint/src/generated; to refresh: pnpm run gen`);
  process.exit(1);
}
console.log(`${files.size} generated files ${check ? "match their schemas" : "written"}`);
