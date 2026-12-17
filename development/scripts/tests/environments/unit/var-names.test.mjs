// PLAT-0021 PR 1: vars aren't inherited by wrangler's environments, so a var
// set only at a Worker's local level reaches no deployed Worker. Launch night
// (Dec 17): Overture's site vars sat at its local level alone, and production
// answered 503 until FU-480 added them to env.production.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorker } from "../../../environments/lib/rules.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const read = (component) => {
  const parsed = readJsonc(readFileSync(join(REPO, `edge/workers/${component}/wrangler.jsonc`), "utf8"));
  assert.ok(parsed.ok);
  return structuredClone(parsed.value);
};
const varNames = (component, config) => checkWorker(component, config).findings.filter((f) => f.rule === "var-names");

test("given every Worker on main, then each var set at local is set at staging and production", () => {
  for (const c of ["cadence", "fermata", "mail-capture", "motif-echo", "motif-fugue", "motif-tonic", "overture"]) assert.deepEqual(varNames(c, read(c)), [], c);
});

test("given Overture as it was before FU-480 (site vars only at local), then each missing var is named for each level", () => {
  const c = read("overture");
  for (const env of ["staging", "production"]) {
    delete c.env[env].vars.SITE_DESCRIPTION;
    delete c.env[env].vars.AGENT_EXAMPLES;
  }
  const found = varNames("overture", c);
  assert.equal(found.length, 4);
  for (const env of ["staging", "production"]) {
    for (const v of ["SITE_DESCRIPTION", "AGENT_EXAMPLES"]) assert.ok(found.some((f) => f.path === `env.${env}.vars` && f.message.includes(v) && f.message.includes(env)), `${env} ${v}`);
  }
});

test("given a var missing from one deployed level only, then only that level is named", () => {
  const c = read("motif-tonic");
  const name = Object.keys(c.vars)[0];
  delete c.env.production.vars[name];
  const found = varNames("motif-tonic", c);
  assert.equal(found.length, 1);
  assert.equal(found[0].path, "env.production.vars");
  assert.match(found[0].message, new RegExp(name));
});

test("given a deployed level with vars local doesn't set (deploy facts), then that is no finding", () => {
  const c = read("fermata");
  c.env.staging.vars.EXTRA_DEPLOY_FACT = "x";
  assert.deepEqual(varNames("fermata", c), []);
});

test("given a deployed level with no vars block at all, then every local var is named for it", () => {
  const c = read("motif-tonic");
  delete c.env.staging.vars;
  const found = varNames("motif-tonic", c);
  const local = Object.keys(c.vars);
  assert.ok(local.length > 0);
  assert.equal(found.length, local.length);
  for (const v of local) assert.ok(found.some((f) => f.path === "env.staging.vars" && f.message.includes(v)), v);
});
