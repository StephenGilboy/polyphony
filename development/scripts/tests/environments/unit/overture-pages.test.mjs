// OVT-0011 PR 5: what turns composed pages on. PAGES is a plain `on` in both
// environments, with nothing for the Owner to set, and the three numbers of
// site.numbers are counted from the deployed commit, so nobody types them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE_NUMBERS_PLACEHOLDER, siteNumbers } from "../../../environments/lib/overture.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";
import { PUBLIC_PLACEHOLDERS } from "../../../environments/lib/rules.mjs";
import { pagesSwitch } from "../../../../../edge/workers/overture/src/domain/compose/config.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const COUNTS = { "pull-requests": 1234, "rust-tests": 56, decisions: 7 };

test("given Overture's wrangler config, staging and production turn composed pages on with a value Overture reads as on, and local doesn't", () => {
  const { value } = readJsonc(readFileSync(join(REPO, "edge/workers/overture/wrangler.jsonc"), "utf8"));
  for (const env of ["staging", "production"]) {
    assert.equal(pagesSwitch(value.env[env].vars.PAGES), "on", env);
    assert.equal(value.env[env].vars.SITE_NUMBERS, SITE_NUMBERS_PLACEHOLDER, env);
  }
  assert.equal(pagesSwitch(value.vars?.PAGES), "off");
});

test("the site's numbers are exactly the three counts; counts that can't be read, or a zero, are refused", () => {
  assert.deepEqual(siteNumbers(() => ({ ok: true, counts: COUNTS })), { ok: true, value: JSON.stringify(COUNTS) });
  assert.match(siteNumbers(() => ({ ok: false, reason: "this clone is shallow" })).reason, /shallow/);
  assert.equal(siteNumbers(() => ({ ok: true, counts: { ...COUNTS, decisions: 0 } })).ok, false);
});

test("the site's numbers are public, so a dry run may show them (D-428)", () => {
  assert.ok(PUBLIC_PLACEHOLDERS.includes(SITE_NUMBERS_PLACEHOLDER));
});
