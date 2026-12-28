// FER-0013 PR 4: only Cadence may bind Fermata's OwnerPages, the entrypoint
// that says who the Owner's browser session stands for (D-426).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OWNER_PAGES_ENTRYPOINT, checkWorker } from "../../../environments/lib/rules.mjs";
import { checkTree } from "../../../environments/lib/tree.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const WORKERS = join(REPO, "edge/workers");
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
/** What the check finds once `component` binds OwnerPages in `env`. */
function found(component, env) {
  const parsed = readJsonc(readFileSync(join(WORKERS, component, "wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  const c = structuredClone(parsed.value);
  const level = env === "local" ? c : c.env[env];
  level.services = [...(level.services ?? []), { binding: "OWNER_PAGES_CALLS", service: `polyphony-fermata-${env}`, entrypoint: OWNER_PAGES_ENTRYPOINT }];
  return checkWorker(component, c, STAGING_ONLY).findings.filter((f) => f.rule === "owner-pages-binder");
}

test("given the repo's own Workers, then none breaks the rule, and its name is the class Fermata exports", () => {
  const tree = checkTree(REPO);
  assert.ok(tree.workers > 1);
  assert.deepEqual(tree.findings.filter((f) => f.rule === "owner-pages-binder"), []);
  assert.match(readFileSync(join(WORKERS, "fermata/src/index.ts"), "utf8"), new RegExp(`export \\{ ${OWNER_PAGES_ENTRYPOINT} \\}`));
});

test("security: given any Worker but Cadence binding OwnerPages, Fermata itself included, at the top level or in either environment, then the check refuses it", () => {
  for (const component of ["overture", "fermata", "backup", "motif-fugue", "motif-repertoire"]) {
    for (const env of ["local", "staging", "production"]) assert.equal(found(component, env).length, 1, `${component} ${env}`);
  }
});

test("given Cadence binding it, then the rule has nothing to say", () => {
  for (const env of ["local", "staging", "production"]) assert.deepEqual(found("cadence", env), [], env);
});
