// CAD-0002 (FU-152): verifyAccessAssertion in the Workers runtime. Web
// Crypto checks the RS256 signature; every other check is Counterpoint's.
// The team key is the testkit's, made at run time (D-27). Security first.
import {
  type AccessTestKey,
  TEST_ACCESS_AUD,
  TEST_ACCESS_CLIENT_ID,
  TEST_ACCESS_TEAM,
  accessAssertion,
  accessTestKey,
  b64url,
  serviceTokenClaims,
} from "@polyphony/testkit/access";
import { beforeAll, describe, expect, it } from "vitest";
import { isAccessKeyList, readAccessFacts, verifyAccessAssertion } from "../src/index.ts";

const NOW = 1_765_000_000;
let key: AccessTestKey;
let other: AccessTestKey;

beforeAll(async () => {
  key = await accessTestKey();
  other = await accessTestKey("other-key");
});

const verify = (token: string, keys = key.jwksJson, now = NOW) => verifyAccessAssertion(token, keys, TEST_ACCESS_TEAM, TEST_ACCESS_AUD, now);
const refused = (detail: string) => ({ ok: false, error: { type: "AccessAssertionRefused", detail } });

describe("security: verifyAccessAssertion refuses what Access didn't sign for this application", () => {
  it("refuses an assertion signed by another key under the team key's kid (a forgery)", async () => {
    expect(await verify(await accessAssertion(key, serviceTokenClaims(NOW), { signWith: other }))).toEqual(refused("BadSignature"));
  });

  it("refuses an assertion whose payload was changed after signing", async () => {
    const token = await accessAssertion(key, serviceTokenClaims(NOW));
    const [h, , s] = token.split(".");
    const p = b64url(new TextEncoder().encode(JSON.stringify(serviceTokenClaims(NOW, { common_name: "someone-else.access" }))));
    expect(await verify(`${h}.${p}.${s}`)).toEqual(refused("BadSignature"));
  });

  it("refuses an alg of none or HS256 before any key is looked at", async () => {
    expect(await verify(await accessAssertion(key, serviceTokenClaims(NOW), { header: { alg: "none" }, signature: new Uint8Array(256) }))).toEqual(refused("Algorithm"));
    expect(await verify(await accessAssertion(key, serviceTokenClaims(NOW), { header: { alg: "HS256" } }))).toEqual(refused("Algorithm"));
  });

  it("refuses an expired, wrong-audience or wrong-issuer assertion even when its signature is good", async () => {
    expect(await verify(await accessAssertion(key, serviceTokenClaims(NOW - 600)))).toEqual(refused("Expired"));
    expect(await verify(await accessAssertion(key, serviceTokenClaims(NOW, { aud: ["another-application"] })))).toEqual(refused("WrongAudience"));
    expect(await verify(await accessAssertion(key, serviceTokenClaims(NOW, { iss: "https://another-team.example.test" })))).toEqual(refused("WrongIssuer"));
  });

  it("refuses a kid the team's keys don't hold, and keys that aren't a JWK Set", async () => {
    expect(await verify(await accessAssertion(other, serviceTokenClaims(NOW)))).toEqual(refused("UnknownKey"));
    expect(await verify(await accessAssertion(key, serviceTokenClaims(NOW)), "<html>not certs</html>")).toEqual(refused("MalformedKeys"));
  });

  it("refuses input it can't take: oversized, a lone surrogate, a non-number time", async () => {
    const big = "a".repeat(9 * 1024);
    expect((await verify(big)).ok).toBe(false);
    expect(await verify(big)).toMatchObject({ error: { type: "AccessAssertionTooLarge" } });
    expect(await verify("\ud800")).toEqual({ ok: false, error: { type: "MalformedInput" } });
    expect(await verifyAccessAssertion("x", key.jwksJson, TEST_ACCESS_TEAM, TEST_ACCESS_AUD, Number.NaN)).toMatchObject({ ok: false });
  });
});

describe("verifyAccessAssertion", () => {
  it("names the service token's client id for a good assertion", async () => {
    expect(await verify(await accessAssertion(key, serviceTokenClaims(NOW)))).toEqual({ ok: true, value: { kind: "ServiceToken", client_id: TEST_ACCESS_CLIENT_ID } });
  });

  it("chooses the key by kid when the team publishes several", async () => {
    const both = JSON.stringify({ keys: [other.publicJwk, key.publicJwk] });
    expect((await verify(await accessAssertion(other, serviceTokenClaims(NOW)), both)).ok).toBe(true);
    expect((await verify(await accessAssertion(key, serviceTokenClaims(NOW)), both)).ok).toBe(true);
  });
});

describe("readAccessFacts (FER-0014): the one rule for how the two settings are written", () => {
  it("answers both settings when each is well formed", () => {
    expect(readAccessFacts(TEST_ACCESS_TEAM, TEST_ACCESS_AUD)).toEqual({ ok: true, value: { teamDomain: TEST_ACCESS_TEAM, aud: TEST_ACCESS_AUD } });
  });

  it.each([
    undefined,
    null,
    7,
    "",
    "{{access-team-domain}}",
    "team.example.test",
    "http://team.example.test",
    "https://team",
    "https://Team.example.test",
    "https://team.example.test/",
    "https://team.example.test:8443",
    "https://user@team.example.test",
    "https://team.example.test\n",
    " https://team.example.test",
  ])("names the team as the problem, never its value, when it is %j", (team) => {
    expect(readAccessFacts(team, TEST_ACCESS_AUD)).toEqual({ ok: false, problem: "missing-access-team" });
  });

  it.each([undefined, null, 7, "", "{{access-aud}}", "two words", "a/b", "a".repeat(129), "aud\n"])("names the audience as the problem, never its value, when it is %j", (aud) => {
    expect(readAccessFacts(TEST_ACCESS_TEAM, aud)).toEqual({ ok: false, problem: "missing-access-aud" });
  });

  it("names the team first when both are wrong", () => {
    expect(readAccessFacts(undefined, undefined)).toEqual({ ok: false, problem: "missing-access-team" });
  });
});

describe("isAccessKeyList", () => {
  it("takes the team's key list, and one with no keys", () => {
    expect(isAccessKeyList(key.jwksJson)).toBe(true);
    expect(isAccessKeyList('{"keys":[]}')).toBe(true);
  });

  it.each([undefined, null, { keys: [] }, "", "<html>Sign in</html>", "null", "[]", "{}", '{"keys":{}}', '{"keys":["a"]}', '{"keys":[{"kid":"a"},7]}', JSON.stringify({ keys: [], pad: "x".repeat(1_000_000) })])(
    "security: refuses what isn't one (case %#)",
    (answer) => {
      expect(isAccessKeyList(answer)).toBe(false);
    },
  );
});
