// Writes schema/profile-document.schema.json from the domain's shape
// (TON-0001). `--check` fails instead when the committed file differs, so
// the exported schema can't drift from the parser.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { profileJsonSchema } from "../src/domain/shape.ts";

const file = resolve(import.meta.dirname, "..", "schema", "profile-document.schema.json");
const want = `${JSON.stringify(profileJsonSchema(), null, 2)}\n`;

if (process.argv.includes("--check")) {
  let have = "";
  try {
    have = readFileSync(file, "utf8");
  } catch {
    // A missing file differs.
  }
  if (have !== want) {
    console.error(`${file} is out of date: run \`pnpm run gen\` in edge/workers/motif-tonic`);
    process.exit(1);
  }
} else {
  writeFileSync(file, want);
}
