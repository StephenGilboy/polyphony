// INFRA-0004 (D-171): the digest Stephen sees binds the plan production applies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planDigest, summaryLines, canonicalJson, jobOutputDigest, digestParts } from "../../../deploy/lib/plan-digest.mjs";

const SENTINEL = "sentinel-digest-5d1e";
const PASS = "passphrase-for-tests-only";
const rc = (address, actions, after = {}) => ({ address, mode: "managed", type: "t", name: "n", change: { actions, before: null, after, after_unknown: {} } });
const plan = (changes, extra = {}) => ({ format_version: "1.2", timestamp: "2026-12-07T00:00:00Z", resource_changes: changes, output_changes: {}, ...extra });

test("given the same changes in another order, the digest is the same", () => {
  const a = plan([rc("a.x", ["create"], { v: 1, w: 2 }), rc("b.y", ["update"], { v: 3 })]);
  const b = plan([rc("b.y", ["update"], { v: 3 }), rc("a.x", ["create"], { w: 2, v: 1 })]);
  assert.equal(planDigest({ production: a, shared: plan([]) }, PASS), planDigest({ shared: plan([]), production: b }, PASS));
});

test("security: given a plan whose values changed between view and apply, the digest changes", () => {
  const a = plan([rc("a.x", ["update"], { target: "one" })]);
  const b = plan([rc("a.x", ["update"], { target: "two" })]);
  assert.notEqual(planDigest({ production: a }, PASS), planDigest({ production: b }, PASS));
});

test("security: given an extra change or a changed action, the digest changes", () => {
  const a = plan([rc("a.x", ["update"])]);
  assert.notEqual(planDigest({ production: a }, PASS), planDigest({ production: plan([rc("a.x", ["update"]), rc("a.y", ["create"])]) }, PASS));
  assert.notEqual(planDigest({ production: a }, PASS), planDigest({ production: plan([rc("a.x", ["delete", "create"])]) }, PASS));
});

test("given refresh-only drift, prior state, no-op and read changes, or a new timestamp, the digest does not change", () => {
  const base = plan([rc("a.x", ["update"], { v: 1 })]);
  const noisy = plan([rc("a.x", ["update"], { v: 1 }), rc("a.z", ["no-op"], { v: 9 }), { ...rc("data.r", ["read"]), mode: "data" }], {
    timestamp: "2027-01-01T00:00:00Z",
    resource_drift: [rc("a.q", ["update"], { v: 5 })],
    prior_state: { values: { x: SENTINEL } },
  });
  assert.equal(planDigest({ production: base }, PASS), planDigest({ production: noisy }, PASS));
});

test("security: given another passphrase, the digest differs (it is keyed, so it can't be precomputed)", () => {
  const a = plan([rc("a.x", ["update"])]);
  assert.notEqual(planDigest({ production: a }, PASS), planDigest({ production: a }, PASS + "x"));
  assert.match(planDigest({ production: a }, PASS), /^[0-9a-f]{64}$/);
});

test("security: given a plan holding a secret, the summary names addresses and actions only", () => {
  const p = plan([rc("module.t.cloudflare_turnstile_widget.this", ["update"], { secret: SENTINEL })], { output_changes: { zone_id: { actions: ["update"], after: SENTINEL } } });
  const text = summaryLines("production", p).join("\n");
  assert.ok(!text.includes(SENTINEL));
  assert.match(text, /production: update module\.t\.cloudflare_turnstile_widget\.this/);
  assert.match(text, /production: output update zone_id/);
  assert.deepEqual(summaryLines("shared", plan([])), ["shared: no changes"]);
});

test("given objects, canonical JSON sorts keys at every depth", () => {
  assert.equal(canonicalJson({ b: [{ d: 1, c: 2 }], a: null }), '{"a":null,"b":[{"c":2,"d":1}]}');
});

// FU-638: GitHub drops a job output that contains any secret's value, and a
// short numeric secret (the budget alert limit) turns up inside a hex digest
// in about one run in five, so the production job got no digest and refused.
test("security: given a digest, its job-output form has no digit and no hex letter, so no numeric or hex secret can appear in it", () => {
  for (let i = 0; i < 200; i += 1) {
    const d = planDigest({ production: plan([rc(`a.x${i}`, ["update"])]) }, PASS);
    const out = jobOutputDigest(d);
    assert.match(out, /^[g-v]{64}$/);
    for (let n = 0; n < 1000; n += 1) assert.ok(!out.includes(String(n)));
  }
});

test("given two digests, their job-output forms are equal exactly when the digests are", () => {
  const a = planDigest({ production: plan([rc("a.x", ["update"], { v: 1 })]) }, PASS);
  const b = planDigest({ production: plan([rc("a.x", ["update"], { v: 2 })]) }, PASS);
  assert.equal(jobOutputDigest(a), jobOutputDigest(a));
  assert.notEqual(jobOutputDigest(a), jobOutputDigest(b));
  assert.equal(jobOutputDigest("0123456789abcdef".repeat(4)), "ghijklmnopqrstuv".repeat(4));
});

test("given anything but a 64-character lower-case hex digest, the job-output form refuses it", () => {
  for (const bad of ["", "0".repeat(63), "0".repeat(65), "A".repeat(64), "g".repeat(64), null]) {
    assert.throws(() => jobOutputDigest(bad), /not a plan digest/);
  }
});

// FU-665: when production's re-plan doesn't match the digest Stephen saw,
// both jobs print the same keyed parts, so the log shows which change or key
// differs, never a value.
test("security: given a plan holding a secret, its digest parts name addresses with a short keyed fingerprint and never a value", () => {
  const p = plan([rc("module.o.cloudflare_notification_policy.budget", ["create"], { email: SENTINEL })], { output_changes: { zone_id: { actions: ["create"], after: SENTINEL } } });
  const lines = digestParts({ production: p, shared: plan([]) }, PASS);
  const text = lines.join("\n");
  assert.ok(!text.includes(SENTINEL));
  assert.match(lines[0], /^key check: [g-v]{12}$/);
  assert.ok(lines.some((l) => /^production: module\.o\.cloudflare_notification_policy\.budget [g-v]{12}$/.test(l)));
  assert.ok(lines.some((l) => /^production: output zone_id [g-v]{12}$/.test(l)));
});

test("given one change's values differ, only that change's part differs; given another passphrase, the key check and every part differ", () => {
  const base = [rc("a.x", ["create"], { v: 1 }), rc("a.y", ["create"], { v: 2 })];
  const a = digestParts({ production: plan(base) }, PASS);
  const b = digestParts({ production: plan([base[0], rc("a.y", ["create"], { v: 3 })]) }, PASS);
  const c = digestParts({ production: plan(base) }, PASS + "x");
  assert.deepEqual(a.filter((l, i) => l !== b[i]), [a.find((l) => l.startsWith("production: a.y "))]);
  assert.ok(a.every((l, i) => l !== c[i]));
});
