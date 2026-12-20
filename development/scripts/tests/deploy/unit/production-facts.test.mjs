// CAD-0005: production's deploy facts come from production's state alone:
// each Worker's Turnstile pair (Fermata's, FU-497; Overture's chat, OVT-0007),
// checked as the Workers check them and never a public test key (D-267), and
// production's storage ids.
import { test } from "node:test";
import assert from "node:assert/strict";
import { turnstileFactsFromOutputs } from "../../../deploy/lib/production-facts.mjs";
import { storageFactsFromOutputs } from "../../../deploy/lib/access-facts.mjs";

// Synthetic widget keys for these tests only, built in parts so the secrets scan never takes them for keys.
const SITEKEY = ["0x4AAAAAAA", "FixtureSite", "key01"].join("");
const SECRET = ["0x4AAAAAAA", "FixtureWidget", "Secret0001"].join("");
const CHAT_SITEKEY = ["0x4AAAAAAA", "FixtureSite", "key02"].join("");
const CHAT_SECRET = ["0x4AAAAAAA", "FixtureWidget", "Secret0002"].join("");
const out = (over = {}) => ({
  fermata_turnstile_sitekey: { value: SITEKEY },
  fermata_turnstile_secret: { sensitive: true, value: SECRET },
  overture_turnstile_sitekey: { value: CHAT_SITEKEY },
  overture_turnstile_secret: { sensitive: true, value: CHAT_SECRET },
  ...over,
});

test("given production's outputs, each Worker's Turnstile pair is kept as it is, by component", () => {
  assert.deepEqual(turnstileFactsFromOutputs(out()), { ok: true, value: { fermata: { sitekey: SITEKEY, secret: SECRET }, overture: { sitekey: CHAT_SITEKEY, secret: CHAT_SECRET } } });
});

test("given a Worker whose widget isn't made yet (neither output), it is left out for the deploy to judge", () => {
  const r = turnstileFactsFromOutputs(out({ overture_turnstile_sitekey: undefined, overture_turnstile_secret: undefined }));
  assert.deepEqual(r, { ok: true, value: { fermata: { sitekey: SITEKEY, secret: SECRET } } });
});

test("security: given a missing, malformed or test-key output, or the same value twice, it refuses naming the output and never the value", () => {
  const testSitekey = ["1x", "0".repeat(20), "AA"].join("");
  for (const [over, name] of [
    [{ fermata_turnstile_sitekey: undefined }, "fermata_turnstile_sitekey"],
    [{ fermata_turnstile_secret: { value: "" } }, "fermata_turnstile_secret"],
    [{ fermata_turnstile_secret: { value: `${SECRET}!` } }, "fermata_turnstile_secret"],
    [{ fermata_turnstile_sitekey: { value: testSitekey } }, "fermata_turnstile_sitekey"],
    [{ fermata_turnstile_secret: { value: SITEKEY } }, "the same value"],
    [{ overture_turnstile_secret: undefined }, "overture_turnstile_secret"],
    [{ overture_turnstile_sitekey: { value: SITEKEY } }, "another widget's key"],
  ]) {
    const r = turnstileFactsFromOutputs(out(over));
    assert.equal(r.ok, false, name);
    assert.ok(r.reason.includes(name), r.reason);
    assert.ok(!r.reason.includes("Fixture") && !r.reason.includes(testSitekey), r.reason);
  }
});

test("given production's storage output, the ids are read and a refusal names production", () => {
  const ok = storageFactsFromOutputs({ storage: { value: { d1: { fermata: "11111111-2222-4333-8444-555555555555" }, kv: { tonic: "0123456789abcdef0123456789abcdef" } } } }, "production");
  assert.ok(ok.ok, ok.reason);
  const bad = storageFactsFromOutputs({}, "production");
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /^production's state has no storage output/);
});
