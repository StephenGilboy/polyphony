// FER-0007 PR 4b (D-331): Cron Triggers in wrangler.jsonc. Fermata's
// staging and production run scheduled() hourly; a triggers key holds only
// crons, one to three five-field expressions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorker } from "../../../environments/lib/rules.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

function fermata() {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/fermata/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  return parsed.value;
}
const withTriggers = (c, triggers) => ({ ...c, env: { ...c.env, staging: { ...c.env.staging, triggers } } });
const cronFindings = (c) => checkWorker("fermata", c).findings.filter((f) => f.rule === "cron-shape" || f.rule === "unknown-key");

test("given Fermata's wrangler.jsonc, its hourly crons pass the conventions", () => {
  const c = fermata();
  assert.deepEqual(c.env.staging.triggers.crons, ["17 * * * *"]);
  assert.deepEqual(c.env.production.triggers.crons, ["17 * * * *"]);
  assert.deepEqual(cronFindings(c), []);
});

test("given a well-formed triggers key, it passes", () => {
  for (const crons of [["0 * * * *"], ["*/15 * * * *", "0 3 * * 1-5"], ["5,35 0-23/2 1 1 *"]]) assert.deepEqual(cronFindings(withTriggers(fermata(), { crons })), [], JSON.stringify(crons));
});

test("given a triggers key of another shape, it is cron-shape, naming where", () => {
  const bad = [
    { triggers: [], at: "env.staging.triggers" },
    { triggers: { crons: ["0 * * * *"], extra: 1 }, at: "env.staging.triggers" },
    { triggers: { crons: [] }, at: "env.staging.triggers.crons" },
    { triggers: { crons: ["0 * * * *", "1 * * * *", "2 * * * *", "3 * * * *"] }, at: "env.staging.triggers.crons" },
    { triggers: { crons: ["0 * * *"] }, at: "env.staging.triggers.crons[0]" },
    { triggers: { crons: ["@hourly"] }, at: "env.staging.triggers.crons[0]" },
    { triggers: { crons: ["0 * * * * *"] }, at: "env.staging.triggers.crons[0]" },
    { triggers: { crons: ["0 * * * MON"] }, at: "env.staging.triggers.crons[0]" },
    { triggers: { crons: [60] }, at: "env.staging.triggers.crons[0]" },
  ];
  for (const { triggers, at } of bad) {
    const found = cronFindings(withTriggers(fermata(), triggers));
    assert.ok(found.some((f) => f.rule === "cron-shape" && f.path === at), `${JSON.stringify(triggers)}: ${JSON.stringify(found)}`);
  }
});
