// CTR-0003: the testkit's test signing keys and claims builder. Run by
// Node's own test runner (Web Crypto's Ed25519 is the same API Workers use).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  OTHER_TEST_KEY,
  TEST_KEY,
  TEST_NOW,
  TESTKIT_MARKER,
  assertNoTestMaterial,
  bytesOfHex,
  testClaims,
} from "../src/claims.ts";

describe("the testkit's test signing keys", () => {
  it("are RFC 8032 TEST 1 and TEST 2: each JWK's private half gives its public key", async () => {
    for (const key of [TEST_KEY, OTHER_TEST_KEY]) {
      const priv = await crypto.subtle.importKey("jwk", key.jwk, "Ed25519", true, ["sign"]);
      const exported = await crypto.subtle.exportKey("jwk", priv);
      assert.equal(exported.x, key.jwk.x);
      const pub = await crypto.subtle.importKey("raw", bytesOfHex(key.publicKeyHex), "Ed25519", false, ["verify"]);
      const msg = new TextEncoder().encode("probe");
      const sig = await crypto.subtle.sign("Ed25519", priv, msg);
      assert.equal(await crypto.subtle.verify("Ed25519", pub, sig, msg), true);
    }
  });
});

describe("the testkit's claims builder", () => {
  it("builds claims for echo, issued now for 30 seconds, with overrides", () => {
    const c = testClaims({ audience: "tonic", scopes: ["tonic:read"] });
    assert.equal(c.audience, "tonic");
    assert.deepEqual(c.scopes, ["tonic:read"]);
    assert.equal(c.expires_at - c.issued_at, 30);
    assert.equal(c.issued_at, TEST_NOW);
  });
});

describe("security: a bundle inspected for test material", () => {
  it("passes when it holds none", () => {
    assertNoTestMaterial("export default { fetch() { return new Response('ok'); } };");
  });

  it("fails on a test key in any encoding, or the builder's marker", () => {
    const bytes = bytesOfHex(TEST_KEY.seedHex);
    for (const planted of [
      TEST_KEY.seedHex,
      TEST_KEY.jwk.d,
      TEST_KEY.jwk.x,
      OTHER_TEST_KEY.publicKeyHex.toUpperCase(),
      Array.from(bytes).join(","),
      `request:"${testClaims().request}"`,
      TESTKIT_MARKER,
    ]) {
      assert.throws(() => assertNoTestMaterial(`var a = "${planted}";`), /test material/, planted);
    }
  });
});
