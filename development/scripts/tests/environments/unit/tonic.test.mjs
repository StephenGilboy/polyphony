// TON-0005 PR 2: the deploy can deliver Tonic's config. {{tonic-frame}} is
// filled from POLYPHONY_TONIC_FRAME (checked by Tonic's own frame rules) and
// {{tonic-publish-keys}} from the root's tonic_publish_keys output (FU-421);
// and only Cadence may bind a Motif (security line 3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS } from "../../../../../edge/packages/testkit/src/environments.ts";
import { VAR_PLACEHOLDERS, checkAll, checkWorker, deployConfigFor } from "../../../environments/lib/rules.mjs";
import { TONIC_FRAME_VAR, TONIC_PUBLISH_KEYS_VAR, planWranglerCall } from "../../../environments/lib/guard.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const FRAME = JSON.stringify({ owner: "Robin Example", about: "Tonic answers questions about Robin Example's published work.", source: "https://forge.example.org/robin/polyphony" });
const KEYS = JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: "publish-1", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" }] });
const OWNER = "FixtureOwnerSubject".padEnd(43, "_");
const STORAGE = { d1: {}, kv: { tonic: "0123456789abcdef0123456789abcdef" } };
const ACCESS = { teamDomain: "https://team.cloudflareaccess.com", aud: "a".repeat(64), ciClientId: `${"b".repeat(32)}.access`, mailCaptureAddress: `capture@${SAMPLE_HOSTS.staging.host}` };
const facts = (over = {}) => ({ ownerSubjectId: OWNER, storage: STORAGE, access: ACCESS, tonicFrame: FRAME, tonicPublishKeys: KEYS, ...over });

/** Tonic's wrangler.jsonc with both placeholders in a level's vars (PR 3 puts them there). */
function tonicWithPlaceholders() {
  const parsed = readJsonc(readFileSync(join(REPO, "edge/workers/motif-tonic/wrangler.jsonc"), "utf8"));
  assert.ok(parsed.ok);
  const c = structuredClone(parsed.value);
  for (const env of ["staging", "production"]) c.env[env].vars = { ...c.env[env].vars, TONIC_FRAME: "{{tonic-frame}}", PUBLISH_VERIFYING_KEYS: "{{tonic-publish-keys}}" };
  return c;
}

test("given the placeholders, both are filled only in staging and production", () => {
  assert.deepEqual(VAR_PLACEHOLDERS["{{tonic-frame}}"], ["staging", "production"]);
  assert.deepEqual(VAR_PLACEHOLDERS["{{tonic-publish-keys}}"], ["staging", "production"]);
  assert.deepEqual(checkWorker("motif-tonic", tonicWithPlaceholders()).findings, []);
});

test("given the frame and the publish keys, staging's Tonic gets them as its vars", () => {
  const r = deployConfigFor("motif-tonic", "staging", tonicWithPlaceholders(), SAMPLE_HOSTS, facts());
  assert.ok(r.ok, r.reason);
  assert.equal(r.value.env.staging.vars.TONIC_FRAME, FRAME);
  assert.equal(r.value.env.staging.vars.PUBLISH_VERIFYING_KEYS, KEYS);
});

test("security: given no frame or a frame Tonic would refuse, the deploy refuses naming the variable and the field, never the value", () => {
  for (const bad of [undefined, "", "not json", "[]", JSON.stringify({ owner: "Robin Example", about: "a" }), JSON.stringify({ ...JSON.parse(FRAME), source: "http://forge.example.org/robin" }), JSON.stringify({ ...JSON.parse(FRAME), extra: "x" })]) {
    const r = deployConfigFor("motif-tonic", "staging", tonicWithPlaceholders(), SAMPLE_HOSTS, facts({ tonicFrame: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /POLYPHONY_TONIC_FRAME/);
    assert.ok(!r.reason.includes("forge.example.org") && !r.reason.includes("Robin"), r.reason);
  }
});

test("security: given publish keys that aren't a JWK Set of Ed25519 public keys, or carry a private member, the deploy refuses without echoing them", () => {
  const priv = JSON.stringify({ keys: [{ ...JSON.parse(KEYS).keys[0], d: "c2VjcmV0LXByaXZhdGUta2V5LW1hdGVyaWFsLXRlc3Q" }] });
  for (const bad of [undefined, "", "{}", JSON.stringify({ keys: [] }), priv, JSON.stringify({ keys: [{ kty: "RSA", kid: "k", n: "x" }] })]) {
    const r = deployConfigFor("motif-tonic", "staging", tonicWithPlaceholders(), SAMPLE_HOSTS, facts({ tonicPublishKeys: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /tonic_publish_keys/);
    assert.ok(!r.reason.includes("c2VjcmV0"), r.reason);
  }
});

test("given the guard, it carries the frame and the publish keys from its environment to the generated config, and nothing when they're unset", () => {
  // A complete deploy config on names nobody routes but the guard accepts (the sample's are refused by design).
  const env = {
    POLYPHONY_STAGING_HOST: "staging.example.net",
    POLYPHONY_STAGING_ZONE: "example.net",
    POLYPHONY_PRODUCTION_HOST: "example.net",
    POLYPHONY_PRODUCTION_ZONE: "example.net",
    POLYPHONY_OWNER_DISPLAY_NAME: "Robin Fixture",
    POLYPHONY_SITE_NAME: "Fixture Site",
    POLYPHONY_OWNER_EMAIL: "owner@example.net",
    POLYPHONY_OWNER_SUBJECT_ID: "A".repeat(43),
    POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@example.net",
    POLYPHONY_LICENCE_HOLDER: "Robin Fixture",
    POLYPHONY_CONTENT_LICENCE: "CC BY-NC-SA 4.0",
    POLYPHONY_LICENCE_REQUEST_POINTER: "https://example.net/licence",
  };
  const dir = { workerDir: join(REPO, "edge/workers/motif-tonic") };
  const argv = ["deploy", "--env", "production"];
  const given = planWranglerCall(argv, { ...env, [TONIC_FRAME_VAR]: FRAME, [TONIC_PUBLISH_KEYS_VAR]: KEYS }, dir);
  assert.ok(given.ok, given.reason);
  assert.equal(given.tonicFrame, FRAME);
  assert.equal(given.tonicPublishKeys, KEYS);
  for (const unset of [{}, { [TONIC_FRAME_VAR]: "", [TONIC_PUBLISH_KEYS_VAR]: "" }]) {
    const none = planWranglerCall(argv, { ...env, ...unset }, dir);
    assert.ok(none.ok, none.reason);
    assert.equal(none.tonicFrame, undefined);
    assert.equal(none.tonicPublishKeys, undefined);
  }
  assert.equal(TONIC_FRAME_VAR, "POLYPHONY_TONIC_FRAME");
  assert.equal(TONIC_PUBLISH_KEYS_VAR, "POLYPHONY_TONIC_PUBLISH_KEYS");
});

test("security: given a Worker other than Cadence with a service binding to a Motif, at any level, the check refuses it (motif-binder)", () => {
  const overture = { name: "polyphony-overture-local", main: "src/index.ts", compatibility_date: "2026-12-01", services: [{ binding: "MOTIF_ECHO", service: "polyphony-motif-echo-local" }] };
  const f = checkAll([{ file: "o", component: "overture", config: overture }]);
  assert.ok(f.some((x) => x.rule === "motif-binder"), JSON.stringify(f));
  const cadence = readJsonc(readFileSync(join(REPO, "edge/workers/cadence/wrangler.jsonc"), "utf8")).value;
  assert.ok(!checkWorker("cadence", cadence).findings.some((x) => x.rule === "motif-binder"));
  const staging = { ...overture, services: [], env: { staging: { name: "polyphony-overture-staging", services: [{ binding: "M", service: "polyphony-motif-tonic-staging" }] } } };
  assert.ok(checkWorker("overture", staging).findings.some((x) => x.rule === "motif-binder"));
});
