// D-373 (PLAT-0021 PR 3): the keyed fingerprint of production's variables
// that production-plan checked and production must match.
import { test } from "node:test";
import assert from "node:assert/strict";
import { configFingerprint, fingerprintParts, fingerprintProblem } from "../../../deploy/lib/config-fingerprint.mjs";
import { jobOutputDigest, planDigest } from "../../../deploy/lib/plan-digest.mjs";

const NAMES = ["POLYPHONY_SITE_NAME", "POLYPHONY_MCP_SERVER_NAME", "POLYPHONY_TONIC_FRAME"];
const ENV = { POLYPHONY_SITE_NAME: "Example Site", POLYPHONY_MCP_SERVER_NAME: "example-server", POLYPHONY_TONIC_FRAME: "frame-value" };
const PASS = "a-state-passphrase";

test("given the same values, the fingerprint is the same whatever the order, and in the job-output form", () => {
  const a = configFingerprint(NAMES, ENV, PASS);
  assert.match(a, /^[g-v]{64}$/);
  assert.equal(configFingerprint([...NAMES].reverse(), { ...ENV }, PASS), a);
});

test("given any changed value, a name set on one side and absent on the other, or another passphrase, the fingerprint changes", () => {
  const a = configFingerprint(NAMES, ENV, PASS);
  assert.notEqual(configFingerprint(NAMES, { ...ENV, POLYPHONY_TONIC_FRAME: "other" }, PASS), a);
  const { POLYPHONY_TONIC_FRAME: _gone, ...less } = ENV;
  assert.notEqual(configFingerprint(NAMES, less, PASS), a, "absent is null, not skipped");
  assert.notEqual(configFingerprint(NAMES, ENV, "another"), a);
  assert.equal(configFingerprint(NAMES, { ...less, POLYPHONY_TONIC_FRAME: "" }, PASS), configFingerprint(NAMES, less, PASS), "empty reads as absent");
});

test("security: the fingerprint is keyed with its own label, so it differs from the plan digest's key for the same input", () => {
  assert.notEqual(configFingerprint(NAMES, ENV, PASS), jobOutputDigest(planDigest({}, PASS)));
  const parts = fingerprintParts(NAMES, ENV, PASS);
  assert.equal(parts.length, NAMES.length + 1);
  for (const v of Object.values(ENV)) assert.ok(!parts.join("\n").includes(v), "no value in the parts");
  assert.throws(() => configFingerprint(NAMES, ENV, ""), /state passphrase/);
});

test("given production's variables match, there is no problem; given one differs, the refusal names only it and says to run the bootstrap", () => {
  const approved = configFingerprint(NAMES, ENV, PASS);
  const approvedParts = fingerprintParts(NAMES, ENV, PASS);
  assert.equal(fingerprintProblem({ names: NAMES, env: ENV, passphrase: PASS, approved, approvedParts }), null);
  const p = fingerprintProblem({ names: NAMES, env: { ...ENV, POLYPHONY_SITE_NAME: "Changed" }, passphrase: PASS, approved, approvedParts });
  assert.match(p[0], /differ .*: POLYPHONY_SITE_NAME$/);
  assert.match(p[1], /run the bootstrap/);
  assert.ok(!p.join("\n").includes("Changed"));
});

test("given a missing or malformed approved fingerprint, it refuses", () => {
  for (const approved of [undefined, "", "abc", "0".repeat(64)]) assert.match(fingerprintProblem({ names: NAMES, env: ENV, passphrase: PASS, approved })[0], /missing or not in the job-output form/);
});
