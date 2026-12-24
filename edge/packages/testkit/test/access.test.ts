// CAD-0002: the testkit's Access team key and assertion builder, and its
// test TokenAuthority. Run by Node's own test runner.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ACCESS_CERTS_BODY, REDIRECTING_ACCESS_TEAM, TEST_ACCESS_AUD, TEST_ACCESS_TEAM, accessAssertion, accessCertsOutbound, accessCertsOutboundFor, accessTestKey, accessTestKeyText, importAccessTestKey, serviceTokenClaims } from "../src/access.ts";
import { testAuthority, testToken } from "../src/authority.ts";
import { TESTKIT_MARKER, assertNoTestMaterial } from "../src/claims.ts";

function decode(segment: string): unknown {
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
}

describe("the testkit's Access team key", () => {
  it("signs an RS256 assertion its own JWK Set verifies, and no other key's does", async () => {
    const key = await accessTestKey();
    const other = await accessTestKey("other");
    const token = await accessAssertion(key, serviceTokenClaims(1_765_000_000));
    const [h, p, s] = token.split(".") as [string, string, string];
    assert.deepEqual(decode(h), { alg: "RS256", kid: key.kid, typ: "JWT" });
    assert.equal((decode(p) as { aud: string[] }).aud[0], TEST_ACCESS_AUD);
    const jwk = JSON.parse(key.jwksJson).keys[0];
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const pub = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
    assert.equal(await crypto.subtle.verify(algorithm, pub, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${p}`)), true);
    const forged = await accessAssertion(key, serviceTokenClaims(1_765_000_000), { signWith: other });
    const [fh, fp, fs] = forged.split(".") as [string, string, string];
    assert.equal(await crypto.subtle.verify(algorithm, pub, Buffer.from(fs, "base64url"), new TextEncoder().encode(`${fh}.${fp}`)), false);
  });

  it("commits no key material: each key is made at run time", async () => {
    const a = await accessTestKey();
    const b = await accessTestKey();
    assert.notEqual(JSON.parse(a.jwksJson).keys[0].n, JSON.parse(b.jwksJson).keys[0].n);
  });
});

describe("the testkit's key for a whole run", () => {
  it("is the same key wherever its text is imported, and its public set holds no private member", async () => {
    const text = await accessTestKeyText("run-key");
    const [a, b] = [await importAccessTestKey(text), await importAccessTestKey(text)];
    assert.equal(a.jwksJson, b.jwksJson);
    assert.deepEqual(Object.keys(JSON.parse(a.jwksJson).keys[0]).sort(), ["alg", "e", "kid", "kty", "n", "use"]);
    assert.equal(await accessAssertion(a, serviceTokenClaims(1_765_000_000)), await accessAssertion(b, serviceTokenClaims(1_765_000_000)));
  });

  it("is what the certs stand-in serves for the synthetic team alone; a redirecting or unknown team gets what it always got", async () => {
    const at = (team: string) => new Request(`${team}/cdn-cgi/access/certs`);
    const outbound = accessCertsOutboundFor("the run's certs");
    assert.equal(await outbound(at(TEST_ACCESS_TEAM)).text(), "the run's certs");
    assert.equal(await accessCertsOutbound(at(TEST_ACCESS_TEAM)).text(), ACCESS_CERTS_BODY);
    assert.equal(outbound(at(REDIRECTING_ACCESS_TEAM)).status, 302);
    assert.equal(outbound(at("https://unknown.example.test")).status, 503);
  });
});

describe("the testkit's TokenAuthority", () => {
  it("maps a marked bearer token to its grant and refuses anything else with 401", async () => {
    const authority = testAuthority({ reader: { scopes: "echo:read" } });
    const req = (auth?: string) => new Request("https://polyphony.test/mcp", { headers: auth ? { authorization: auth } : {} });
    const ok = await authority.authenticate(req(`Bearer ${testToken("reader")}`));
    assert.deepEqual(ok, { ok: true, subject: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", grant: "grant-reader", scopes: "echo:read" });
    for (const auth of [undefined, "Bearer reader", `Bearer ${testToken("nobody")}`, `Basic ${testToken("reader")}`]) {
      assert.deepEqual(await authority.authenticate(req(auth)), { ok: false, status: 401 });
    }
    assert.equal(authority.calls.length, 5);
  });

  it("is found by assertNoTestMaterial wherever its tokens appear", () => {
    assert.ok(testToken("x").includes(TESTKIT_MARKER));
    assert.throws(() => assertNoTestMaterial(`const t = "${testToken("x")}";`));
  });
});
