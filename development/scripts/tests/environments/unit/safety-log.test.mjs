// FU-977: only Fermata may bind the bucket that holds its safety log (OPS-0005, D-398).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorker } from "../../../environments/lib/rules.mjs";
import { checkTree } from "../../../environments/lib/tree.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
const ENVIRONMENTS = ["local", "staging", "production"];
const read = (component) => {
  const parsed = readJsonc(readFileSync(join(REPO, `edge/workers/${component}/wrangler.jsonc`), "utf8"));
  assert.ok(parsed.ok);
  return structuredClone(parsed.value);
};
const levelOf = (c, env) => (env === "local" ? c : c.env[env]);
/** The bucket Fermata's own config binds as SAFETY_LOG, so a renamed bucket can't leave the rule behind. */
const safetyLog = (env) => levelOf(read("fermata"), env).r2_buckets.find((b) => b.binding === "SAFETY_LOG").bucket_name;
const found = (component, c) => checkWorker(component, c, STAGING_ONLY).findings.filter((f) => f.rule === "safety-log-binder");

test("given the repo's own Workers, then Fermata binds the safety log in every environment and no other Worker does", () => {
  for (const env of ENVIRONMENTS) assert.equal(typeof safetyLog(env), "string", env);
  const tree = checkTree(REPO);
  assert.ok(tree.workers > 1);
  assert.deepEqual(tree.findings.filter((f) => f.rule === "safety-log-binder"), []);
});

test("security: given any Worker but Fermata binding the safety log's bucket, in any environment, then the check refuses it and says where", () => {
  const others = readdirSync(join(REPO, "edge/workers"), { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "fermata")
    .map((d) => d.name);
  assert.ok(others.includes("motif-fugue") && others.includes("backup"));
  for (const component of others) {
    for (const env of ENVIRONMENTS) {
      const c = read(component);
      const level = levelOf(c, env);
      const own = level.r2_buckets ?? [];
      level.r2_buckets = [...own, { binding: "MORE", bucket_name: safetyLog(env) }];
      const at = `${env === "local" ? "" : `env.${env}.`}r2_buckets[${own.length}].bucket_name`;
      assert.deepEqual(found(component, c).map((f) => f.path), [at], `${component} ${env}`);
    }
  }
});

test("security: given the safety log's bucket under Fermata's own binding name, or with a jurisdiction, then another Worker is still refused", () => {
  for (const extra of [{ binding: "SAFETY_LOG" }, { binding: "MORE", jurisdiction: "eu" }]) {
    const c = read("motif-fugue");
    c.env.production.r2_buckets.push({ ...extra, bucket_name: safetyLog("production") });
    assert.equal(found("motif-fugue", c).length, 1, JSON.stringify(extra));
  }
});
