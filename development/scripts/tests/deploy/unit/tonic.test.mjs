// TON-0005 PR 2: Tonic's deploy config. POLYPHONY_TONIC_FRAME is required
// exactly when a run fills {{tonic-frame}} and is checked by Tonic's own
// frame rules; the publish keys come from the root's tonic_publish_keys
// output, which the deploy now passes to tofu (FU-421).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("given staging's outputs, the access facts keep tonic_publish_keys, checked as Ed25519 public keys only", () => {
  const keys = JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: "publish-1", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" }] });
  const outputs = (k) => ({
    access_team_domain: { value: "https://team.cloudflareaccess.com" },
    access_aud: { value: "a".repeat(64) },
    access_tokens: { value: { ci: { client_id: `${"b".repeat(32)}.access` } } },
    mail_capture_address: { value: "capture@staging.example.org" },
    tonic_publish_keys: { value: k },
  });
  const r = accessFactsFromOutputs(outputs(keys));
  assert.ok(r.ok, r.reason);
  assert.equal(r.value.tonicPublishKeys, keys);
  // The root's default before the bootstrap writes keys: kept, so the deploy
  // runs, and the guard refuses to fill Tonic from it.
  const empty = accessFactsFromOutputs(outputs('{"keys":[]}'));
  assert.ok(empty.ok, empty.reason);
  // A state without the output (applied before TON-0003) likewise passes nothing on.
  const { tonic_publish_keys: _, ...without } = outputs(keys);
  const none = accessFactsFromOutputs(without);
  assert.ok(none.ok, none.reason);
  assert.equal(none.value.tonicPublishKeys, undefined);
  const priv = JSON.stringify({ keys: [{ ...JSON.parse(keys).keys[0], d: "c2VjcmV0LXByaXZhdGUta2V5LW1hdGVyaWFsLXRlc3Q" }] });
  for (const bad of [priv, "{}", "not json", 7]) {
    const b = accessFactsFromOutputs(outputs(bad));
    assert.equal(b.ok, false, String(bad));
    assert.match(b.reason, /tonic_publish_keys/);
    assert.ok(!b.reason.includes("c2VjcmV0"));
  }
});

test("given deploy.yml, every job that runs tofu passes TF_VAR_tonic_publish_keys from its environment's variables (FU-421), and the deploying jobs the frame", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const job = (name, next) => yml.slice(yml.indexOf(`\n  ${name}:\n`), next ? yml.indexOf(`\n  ${next}:\n`) : undefined);
  for (const [name, next] of [["staging", "staging-live"], ["production-plan", "production"], ["production", null]]) {
    assert.match(job(name, next), /\n {10}TF_VAR_tonic_publish_keys: \$\{\{ vars\.TF_VAR_tonic_publish_keys \}\}\n/, name);
  }
  for (const [name, next] of [["staging", "staging-live"], ["production", null]]) {
    assert.match(job(name, next), /\n {10}POLYPHONY_TONIC_FRAME: \$\{\{ vars\.POLYPHONY_TONIC_FRAME \}\}\n/, name);
  }
});

test("given the repo settings, staging's and production's environments list the frame", () => {
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const env of ["staging", "production"]) assert.ok(settings.environments[env].variables.includes(VAR), env);
});

test("given an unset TF_VAR_tonic_publish_keys (an empty string from GitHub), a root's command doesn't get it, so the root uses its default; a set one passes through", () => {
  const keys = JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: "publish-1", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" }] });
  for (const [job, root] of [["staging", "staging"], ["production-plan", "production"], ["production", "production"]]) {
    const unset = rootEnv(job, root, { ...base(job), TF_VAR_tonic_publish_keys: "" });
    assert.ok(unset.ok, unset.reason);
    assert.equal(Object.hasOwn(unset.env, "TF_VAR_tonic_publish_keys"), false, job);
    const given = rootEnv(job, root, { ...base(job), TF_VAR_tonic_publish_keys: keys });
    assert.equal(given.env.TF_VAR_tonic_publish_keys, keys, job);
  }
});

// TON-0005 PR 2b (FU-421): the drift job plans staging and production with each root's own publish keys.
test("given the drift job, each root's tofu gets its own publish keys as TF_VAR_tonic_publish_keys, and an unset one is dropped", () => {
  const set = (kid) => JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid, x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" }] });
  const env = { ...base("drift"), STAGING_TF_VAR_tonic_publish_keys: set("tonic-staging-1"), PRODUCTION_TF_VAR_tonic_publish_keys: set("tonic-production-1") };
  for (const [root, kid] of [["staging", "tonic-staging-1"], ["production", "tonic-production-1"]]) {
    const r = rootEnv("drift", root, env);
    assert.ok(r.ok, r.reason);
    assert.equal(r.env.TF_VAR_tonic_publish_keys, set(kid), root);
    assert.equal(r.env.STAGING_TF_VAR_tonic_publish_keys, undefined, `${root}: no other root's copy`);
    assert.equal(r.env.PRODUCTION_TF_VAR_tonic_publish_keys, undefined, `${root}: no other root's copy`);
  }
  const shared = rootEnv("drift", "shared", env);
  assert.equal(shared.env.TF_VAR_tonic_publish_keys, undefined);
  const unset = rootEnv("drift", "staging", { ...env, STAGING_TF_VAR_tonic_publish_keys: "" });
  assert.equal(Object.hasOwn(unset.env, "TF_VAR_tonic_publish_keys"), false);
});

test("given drift.yml and the repo settings, the drift job passes both prefixed publish key variables from its environment", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/drift.yml"), "utf8");
  for (const n of ["STAGING_TF_VAR_tonic_publish_keys", "PRODUCTION_TF_VAR_tonic_publish_keys"]) {
    assert.match(yml, new RegExp(`\\n {10}${n}: \\$\\{\\{ vars\\.${n} \\}\\}\\n`), n);
  }
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const n of ["STAGING_TF_VAR_tonic_publish_keys", "PRODUCTION_TF_VAR_tonic_publish_keys"]) assert.ok(settings.environments.drift.variables.includes(n), n);
});

// TON-0005 PR 3: Tonic deploys to staging with its issuer and frame. It names
// no publish keys: the Profile is written through Tonic (TON-0007), whose
// first PR gives Tonic its own pair as secrets. Until then it answers
// Unavailable. Production gets Tonic with CAD-0005, like Echo and Cadence.
test("given the repo, a staging run fills Tonic's issuer and frame and no publish keys, and production fills neither", () => {
  const staging = placeholdersInRun(REPO, "staging");
  for (const p of ["{{tonic-frame}}", "{{mcp-url}}"]) assert.ok(staging.has(p), p);
  assert.ok(!staging.has("{{tonic-publish-keys}}"), "the roots' empty default would stop the guard");
  const production = placeholdersInRun(REPO, "production");
  assert.ok(!production.has("{{tonic-frame}}"), "production deploys no Tonic yet (staging-only)");
});
