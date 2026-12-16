// TON-0005 PR 2: Tonic's deploy config. POLYPHONY_TONIC_FRAME is required
// exactly when a run fills {{tonic-frame}} and is checked by Tonic's own
// frame rules. Tonic's publish keys are its own generated tonic-profile pair
// since TON-0007, so no root, workflow, access fact or setting carries them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tonicFrameProblem } from "../../../environments/lib/tonic.mjs";
import { parseTonicFrame } from "../../../../../edge/workers/motif-tonic/src/domain/config.ts";
import { CONDITIONAL_VARS, checkJob, requiredNames, rootEnv } from "../../../deploy/lib/config.mjs";
import { accessFactsFromOutputs } from "../../../deploy/lib/access-facts.mjs";
import { placeholdersInRun } from "../../../deploy/lib/workers.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const VAR = "POLYPHONY_TONIC_FRAME";
const FRAME = { owner: "Robin Example", about: "Tonic answers questions about Robin Example's published work.", source: "https://forge.example.org/robin/polyphony" };
const base = (job) => Object.fromEntries(requiredNames(job).map((n) => [n, "set"]));
const SAMPLES = [
  JSON.stringify(FRAME),
  undefined,
  "",
  "not json",
  "[]",
  "null",
  JSON.stringify({ owner: FRAME.owner, about: FRAME.about }),
  JSON.stringify({ ...FRAME, extra: "x" }),
  JSON.stringify({ ...FRAME, owner: 7 }),
  JSON.stringify({ ...FRAME, about: "a".repeat(501) }),
  JSON.stringify({ ...FRAME, source: "http://forge.example.org/robin" }),
  JSON.stringify({ ...FRAME, owner: "Robin\u0000Example" }),
];

test("given any frame, the deploy's check and Tonic's own parser agree on whether it is accepted", () => {
  for (const s of SAMPLES) assert.equal(tonicFrameProblem(s) === null, parseTonicFrame(s).ok, String(s));
});

test("security: a refused frame names the variable and Tonic's reason, never the value", () => {
  for (const s of SAMPLES.slice(1)) {
    const p = tonicFrameProblem(s);
    assert.match(p, /^POLYPHONY_TONIC_FRAME/);
    assert.ok(!p.includes("Robin") && !p.includes("forge.example.org"), p);
  }
});

test("given the Workers a run deploys, the frame is required when one fills {{tonic-frame}}, and a bad one refuses by name", () => {
  assert.deepEqual(CONDITIONAL_VARS[VAR], ["{{tonic-frame}}"]);
  const uses = new Set(["{{tonic-frame}}"]);
  for (const job of ["staging", "production"]) {
    assert.ok(checkJob(job, base(job), { placeholders: uses }).some((x) => x.includes(`${VAR} not set`)), job);
    assert.ok(!checkJob(job, base(job), { placeholders: new Set() }).some((x) => x.includes(VAR)), `${job}: a run without Tonic needs none`);
    const bad = checkJob(job, { ...base(job), [VAR]: JSON.stringify({ ...FRAME, source: "http://x.example" }) }, { placeholders: uses });
    assert.ok(bad.some((x) => x.includes(VAR)) && !bad.join(" ").includes("x.example"), bad.join("; "));
  }
});

test("given staging's outputs, the access facts carry no publish keys, whatever the state still holds (TON-0007)", () => {
  const outputs = {
    access_team_domain: { value: "https://team.cloudflareaccess.com" },
    access_aud: { value: "a".repeat(64) },
    access_tokens: { value: { ci: { client_id: `${"b".repeat(32)}.access` } } },
    mail_capture_address: { value: "capture@staging.example.org" },
  };
  for (const extra of [{}, { tonic_publish_keys: { value: '{"keys":[]}' } }, { tonic_publish_keys: { value: "not json" } }]) {
    const r = accessFactsFromOutputs({ ...outputs, ...extra });
    assert.ok(r.ok, r.reason);
    assert.deepEqual(Object.keys(r.value).sort(), ["aud", "ciClientId", "mailCaptureAddress", "teamDomain"]);
  }
});

test("given deploy.yml, the deploying jobs pass the frame", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const job = (name, next) => yml.slice(yml.indexOf(`\n  ${name}:\n`), next ? yml.indexOf(`\n  ${next}:\n`) : undefined);
  for (const [name, next] of [["staging", "staging-live"], ["production", null]]) {
    assert.match(job(name, next), /\n {10}POLYPHONY_TONIC_FRAME: \$\{\{ vars\.POLYPHONY_TONIC_FRAME \}\}\n/, name);
  }
});

test("given the repo settings, staging's and production's environments list the frame", () => {
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const env of ["staging", "production"]) assert.ok(settings.environments[env].variables.includes(VAR), env);
});

test("security: given the retired publish key names, no workflow passes them, no environment lists them, and no root's command gets one (TON-0007)", () => {
  const names = ["TF_VAR_tonic_publish_keys", "STAGING_TF_VAR_tonic_publish_keys", "PRODUCTION_TF_VAR_tonic_publish_keys", "POLYPHONY_TONIC_PUBLISH_KEYS"];
  for (const f of ["deploy.yml", "drift.yml"]) {
    const yml = readFileSync(join(REPO, ".github/workflows", f), "utf8");
    for (const n of names) assert.ok(!yml.includes(n), `${f} names ${n}`);
  }
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const [env, e] of Object.entries(settings.environments)) for (const n of names) assert.ok(!(e.variables ?? []).includes(n), `${env} lists ${n}`);
  for (const root of ["staging", "production"]) for (const f of readdirSync(join(REPO, "infra/roots", root)).filter((x) => x.endsWith(".tf"))) assert.ok(!readFileSync(join(REPO, "infra/roots", root, f), "utf8").includes("tonic_publish_keys"), `${root}/${f}`);
});

// TON-0005 PR 3: Tonic deploys to staging with its issuer and frame. Its
// publish keys are its own generated pair, as secrets (TON-0007).
// CAD-0005 releases Tonic to production with Cadence (Echo stays on staging).
test("given the repo, staging and production runs fill Tonic's issuer and frame and no publish keys", () => {
  const staging = placeholdersInRun(REPO, "staging");
  for (const p of ["{{tonic-frame}}", "{{mcp-url}}"]) assert.ok(staging.has(p), p);
  assert.ok(!staging.has("{{tonic-publish-keys}}"), "the keys are secrets, never a placeholder");
  const production = placeholdersInRun(REPO, "production");
  for (const p of ["{{tonic-frame}}", "{{mcp-url}}"]) assert.ok(production.has(p), `production ${p}`);
  assert.ok(!production.has("{{tonic-publish-keys}}"), "production: the keys are secrets");
});
