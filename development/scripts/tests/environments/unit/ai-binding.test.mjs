// OVT-0007 PR 2 (D-387): Workers AI is bound only in staging and production.
// A Worker that binds `ai` binds the same `ai` ({ binding } only) in both
// deployed environments and never at local (it bills even in wrangler dev,
// D-13); Workers that never bind it are untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorker } from "../../../environments/lib/rules.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
/** The Workers the deploy keeps off production: a binding to one may be left out there (REP-0007). */
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
const read = (c) => {
  const parsed = readJsonc(readFileSync(join(REPO, `edge/workers/${c}/wrangler.jsonc`), "utf8"));
  assert.ok(parsed.ok);
  return structuredClone(parsed.value);
};
/** Overture with `ai` at exactly the given levels (local is the top level). */
function overture(levels, value = { binding: "AI" }) {
  const c = read("overture");
  delete c.ai;
  for (const e of ["staging", "production"]) delete c.env[e].ai;
  for (const l of levels) {
    if (l === "local") c.ai = value;
    else c.env[l].ai = value;
  }
  return c;
}
const rules = (c) => checkWorker("overture", c).findings.map((f) => f.rule);

test("given Overture's wrangler.jsonc as committed (OVT-0007 PR 3), the check passes: ai in staging and production, none at local", () => {
  const c = read("overture");
  assert.equal(c.ai, undefined);
  assert.deepEqual([c.env.staging.ai, c.env.production.ai], [{ binding: "AI" }, { binding: "AI" }]);
  assert.deepEqual(checkWorker("overture", c).findings, []);
});

test("given ai in staging and production only, the check passes: local's absence is the one exemption from the same-bindings rule", () => {
  assert.deepEqual(checkWorker("overture", overture(["staging", "production"])).findings, []);
});

test("given no Worker binding ai, nothing changes: Cadence, Fermata and Tonic still pass as they are", () => {
  for (const c of ["cadence", "fermata", "motif-tonic"]) assert.deepEqual(checkWorker(c, read(c), STAGING_ONLY).findings, [], c);
});

test("security: given ai at local, the check refuses it, even when every level binds it (D-13: local dev never spends)", () => {
  assert.ok(rules(overture(["local", "staging", "production"])).includes("ai-local"));
  assert.ok(rules(overture(["local"])).includes("ai-local"));
});

test("security: given ai in one deployed environment but not the other, the check refuses it", () => {
  for (const one of ["staging", "production"]) {
    const f = checkWorker("overture", overture([one])).findings;
    assert.ok(f.some((x) => x.rule === "binding-names" && x.message.includes("ai:AI")), `${one}: ${JSON.stringify(f)}`);
  }
});

test("given ai with any key but binding, or no binding name, the check refuses it", () => {
  assert.ok(rules(overture(["staging", "production"], { binding: "AI", remote: true })).includes("ai-shape"));
  assert.ok(rules(overture(["staging", "production"], {})).includes("ai-shape"));
  assert.ok(rules(overture(["staging", "production"], "AI")).includes("ai-shape"));
});

test("given different ai binding names in staging and production, the check refuses it (the same binding everywhere it is bound)", () => {
  const c = overture(["staging", "production"]);
  c.env.production.ai = { binding: "MODELS" };
  assert.ok(rules(c).includes("binding-names"));
});
