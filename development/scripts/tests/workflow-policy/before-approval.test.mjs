// D-373 (PLAT-0021 PR 3): deploy.yml's production-plan job runs the dry run
// before the approval, so it reads no write credential and no Owner secret;
// production checks the config fingerprint production-plan emits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorkflow, readYaml } from "../../lib/workflow-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const NAME = ".github/workflows/deploy.yml";
const TEXT = readFileSync(join(ROOT, NAME), "utf8");
const problems = (text) => checkWorkflow(readYaml(text, NAME), NAME);
const PLAN_ENV = "          CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION: ${{ secrets.CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION }}\n";

test("given deploy.yml as written, the policy accepts it", () => {
  assert.deepEqual(problems(TEXT), []);
});

test("security: given a write credential or an Owner secret in production-plan, the policy refuses it", () => {
  assert.ok(TEXT.includes(PLAN_ENV));
  for (const n of ["CLOUDFLARE_API_TOKEN", "TF_STATE_R2_ACCESS_KEY_ID", "SHARED_TF_STATE_R2_SECRET_ACCESS_KEY", "POLYPHONY_OWNER_EMAIL", "POLYPHONY_SUBJECT_PEPPER", "GH_SETTINGS_READ_TOKEN", "CLOUDFLARE_API_TOKEN_SOMETHING_NEW"]) {
    const p = problems(TEXT.replace(PLAN_ENV, `${PLAN_ENV}          ${n}: \${{ secrets.${n} }}\n`));
    assert.ok(p.some((x) => x.includes(`${n} can't be read before the approval`)), `${n}: ${p.join("\n")}`);
  }
});

test("security: given a secrets reference in production-plan that names no secret (bracket form, the whole secrets object), the policy refuses it", () => {
  for (const ref of ["secrets['CLOUDFLARE_API_TOKEN']", "toJSON(secrets)", 'secrets["TF_STATE_R2_ACCESS_KEY_ID"]']) {
    const p = problems(TEXT.replace(PLAN_ENV, `${PLAN_ENV}          X: \${{ ${ref} }}\n`));
    assert.ok(p.some((x) => x.includes("a secrets reference that names no secret")), `${ref}: ${p.join("\n") || "(no problems)"}`);
  }
});

test("security: given a production job that doesn't read production-plan's config fingerprint, the policy refuses it", () => {
  const line = "          EXPECTED_CONFIG: ${{ needs.production-plan.outputs.config }}\n";
  const parts = "          EXPECTED_CONFIG_PARTS: ${{ needs.production-plan.outputs.config_parts }}\n";
  assert.ok(TEXT.includes(line) && TEXT.includes(parts));
  for (const text of [TEXT.replace(line, "").replace(parts, ""), TEXT.replace(line, "")]) {
    const p = problems(text);
    assert.ok(p.some((x) => /production must read needs\.production-plan\.outputs\.config/.test(x)), p.join("\n"));
  }
});
