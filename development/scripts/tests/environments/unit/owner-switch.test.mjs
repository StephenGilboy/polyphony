// CAD-0008 PR 3: no Worker in the repo may bind Cadence's OwnerSwitch, the
// entrypoint the Owner's command switches Motifs through (D-433).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OWNER_SWITCH_ENTRYPOINT, checkWorker } from "../../../environments/lib/rules.mjs";
import { checkTree } from "../../../environments/lib/tree.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
const read = (component) => {
  const parsed = readJsonc(readFileSync(join(REPO, `edge/workers/${component}/wrangler.jsonc`), "utf8"));
  assert.ok(parsed.ok);
  return structuredClone(parsed.value);
};
const found = (component, c) => checkWorker(component, c, STAGING_ONLY).findings.filter((f) => f.rule === "owner-switch");

test("given the repo's own Workers, then none binds OwnerSwitch, and the rule's name is the class Cadence exports", () => {
  const tree = checkTree(REPO);
  assert.ok(tree.workers > 1);
  assert.deepEqual(tree.findings.filter((f) => f.rule === "owner-switch"), []);
  assert.match(readFileSync(join(REPO, "edge/workers/cadence/src/index.ts"), "utf8"), new RegExp(`export \\{ ${OWNER_SWITCH_ENTRYPOINT} \\}`));
});

test("security: given any Worker binding OwnerSwitch, Cadence itself included, at the top level or in either environment, then the check refuses it", () => {
  for (const component of ["overture", "cadence", "fermata"]) {
    for (const env of ["local", "staging", "production"]) {
      const c = read(component);
      const level = env === "local" ? c : c.env[env];
      level.services = [...(level.services ?? []), { binding: "SWITCH", service: `polyphony-cadence-${env}`, entrypoint: OWNER_SWITCH_ENTRYPOINT }];
      assert.equal(found(component, c).length, 1, `${component} ${env}`);
    }
  }
});

test("security: given every workflow in the repo, then none names the Owner's command or the entrypoint", () => {
  const files = readdirSync(join(REPO, ".github/workflows"));
  assert.ok(files.includes("deploy.yml"));
  for (const f of files) assert.doesNotMatch(readFileSync(join(REPO, ".github/workflows", f), "utf8"), /motif-switch|OwnerSwitch/i, f);
});
