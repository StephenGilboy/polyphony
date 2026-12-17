// CAD-0003: the pure half of Cadence as an OAuth resource server: the
// bearer token, the protected resource metadata, the challenges, the two
// routes and the authorization server setting (D-290).
import { TEST_KEY } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import { MAX_BEARER_CHARS, bearerToken } from "../../src/domain/auth/bearer.ts";
import { insufficientScopeChallenge, missingTokenChallenge, refusedTokenChallenge } from "../../src/domain/auth/challenge.ts";
import { METADATA_PATH, metadataUrl, protectedResourceMetadata } from "../../src/domain/auth/metadata.ts";
import { parseConfig } from "../../src/domain/config.ts";
import { classifyRequest } from "../../src/domain/request.ts";

const META = "https://h.example/.well-known/oauth-protected-resource/mcp";

describe("bearerToken: exactly one RFC 6750 bearer token from the Authorization header", () => {
  it("finds none when there is no Authorization header", () => {
    expect(bearerToken(null)).toEqual({ kind: "absent" });
  });

  it("takes a b64token after `Bearer `, the scheme in any case, Fermata's `:`-joined tokens included", () => {
    expect(bearerToken("Bearer abc.DEF-_~+/9==")).toEqual({ kind: "token", token: "abc.DEF-_~+/9==" });
    expect(bearerToken("bearer abc")).toEqual({ kind: "token", token: "abc" });
    expect(bearerToken("BEARER abc")).toEqual({ kind: "token", token: "abc" });
    // The library's real shape: SubjectId (43) : Grant id (16) : secret (32), 93 characters.
    const fermata = `${"A".repeat(43)}:${"g".repeat(16)}:${"s".repeat(32)}`;
    expect(fermata).toHaveLength(93);
    expect(bearerToken(`Bearer ${fermata}`)).toEqual({ kind: "token", token: fermata });
    expect(bearerToken(`Bearer ${"a".repeat(MAX_BEARER_CHARS)}`)).toEqual({ kind: "token", token: "a".repeat(MAX_BEARER_CHARS) });
  });

  it.each([
    ["another scheme", "Basic dXNlcjpwYXNz"],
    ["the scheme alone", "Bearer"],
    ["an empty token", "Bearer "],
    ["two spaces", "Bearer  abc"],
    ["a space inside", "Bearer abc def"],
    ["a trailing space", "Bearer abc "],
    ["two headers joined by the runtime", "Bearer abc, Bearer def"],
    ["a comma", "Bearer abc,def"],
    ["a quote", 'Bearer "abc"'],
    ["padding before the end", "Bearer ab=c"],
    ["a token over the bound", `Bearer ${"a".repeat(MAX_BEARER_CHARS + 1)}`],
    ["a tab", "Bearer\tabc"],
    ["a newline", "Bearer abc\ndef"],
  ])("refuses %s as malformed", (_what, header) => {
    expect(bearerToken(header)).toEqual({ kind: "malformed" });
  });

  it("never takes a token holding a character outside RFC 6750's alphabet (a seeded sweep)", () => {
    const alphabet = /^[A-Za-z0-9\-._~+/:]+=*$/;
    let seed = 0x2545f491;
    const next = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 0x100000000;
    };
    for (let i = 0; i < 2000; i++) {
      const length = 1 + Math.floor(next() * 24);
      let token = "";
      for (let j = 0; j < length; j++) token += String.fromCharCode(32 + Math.floor(next() * 95));
      const got = bearerToken(`Bearer ${token}`);
      if (got.kind === "token") expect(alphabet.test(got.token) && got.token === token, token).toBe(true);
      else expect(alphabet.test(token), token).toBe(false);
    }
  });
});

describe("the protected resource metadata (RFC 9728)", () => {
  it("lives at the well-known prefix followed by the resource's path", () => {
    expect(METADATA_PATH).toBe("/.well-known/oauth-protected-resource/mcp");
    expect(metadataUrl("https://h.example/mcp")).toBe(META);
  });

  it("has no URL for a resource that isn't https://<host>/mcp", () => {
    for (const r of ["http://h.example/mcp", "https://h.example/other", "https://h.example:8443/mcp", "https://u@h.example/mcp", "https://h.example/mcp?x=1", "https://h.example/mcp#f", "not a url"]) {
      expect(metadataUrl(r), r).toBeUndefined();
    }
  });

  it("names the resource byte for byte, one authorization server, the given Scopes and header-only bearer tokens, and nothing else", () => {
    const doc = protectedResourceMetadata({ resource: "https://h.example/mcp", authorizationServer: "https://h.example/oauth", scopes: ["echo:read", "tonic:read"] });
    expect(doc).toEqual({
      resource: "https://h.example/mcp",
      authorization_servers: ["https://h.example/oauth"],
      scopes_supported: ["echo:read", "tonic:read"],
      bearer_methods_supported: ["header"],
    });
    expect(Object.keys(doc ?? {})).not.toContain("resource_name");
  });

  it("security: refuses a plain-HTTP URL and anything that isn't a Scope name, offline_access included", () => {
    const good = { resource: "https://h.example/mcp", authorizationServer: "https://h.example/oauth", scopes: ["echo:read"] };
    expect(protectedResourceMetadata({ ...good, resource: "http://h.example/mcp" })).toBeUndefined();
    expect(protectedResourceMetadata({ ...good, authorizationServer: "http://h.example/oauth" })).toBeUndefined();
    expect(protectedResourceMetadata({ ...good, scopes: ["echo:read", "offline_access"] })).toBeUndefined();
    expect(protectedResourceMetadata({ ...good, scopes: ['echo:read" x="y'] })).toBeUndefined();
  });
});

describe("the Bearer challenges (RFC 6750 §3)", () => {
  it("tells a client with no token where the metadata is and which Scopes to ask for, with no error code", () => {
    expect(missingTokenChallenge(META, ["echo:read", "tonic:read"])).toBe(`Bearer resource_metadata="${META}", scope="echo:read tonic:read"`);
    expect(missingTokenChallenge(META, [])).toBe(`Bearer resource_metadata="${META}"`);
  });

  it("gives every refused token one invalid_token challenge, and a missing Scope insufficient_scope, each naming the metadata", () => {
    expect(refusedTokenChallenge(META)).toBe(`Bearer error="invalid_token", resource_metadata="${META}"`);
    expect(insufficientScopeChallenge(META, "echo:read")).toBe(`Bearer error="insufficient_scope", scope="echo:read", resource_metadata="${META}"`);
  });
});

describe("classifyRequest: the metadata's route (D-290)", () => {
  const facts = (method: string, url: string, origin: string | null = null) => ({ method, url, origin, contentType: null, contentLength: null });
  const https = { requireHttps: true };

  it("serves GET and HEAD, answers OPTIONS as its CORS preflight, from any Origin", () => {
    expect(classifyRequest(facts("GET", `https://h.example${METADATA_PATH}`), https)).toEqual({ ok: true, route: "metadata" });
    expect(classifyRequest(facts("HEAD", `https://h.example${METADATA_PATH}`, "https://client.example"), https)).toEqual({ ok: true, route: "metadata" });
    expect(classifyRequest(facts("OPTIONS", `https://h.example${METADATA_PATH}`, "https://client.example"), https)).toEqual({ ok: true, route: "metadata-preflight" });
  });

  it("refuses any other method with 405 naming the three, plain HTTP with 400, and every over-match with 404", () => {
    for (const method of ["POST", "PUT", "DELETE"]) {
      const r = classifyRequest(facts(method, `https://h.example${METADATA_PATH}`), https);
      expect(r).toMatchObject({ ok: false, status: 405, headers: { allow: "GET, HEAD, OPTIONS" } });
    }
    expect(classifyRequest(facts("GET", `http://h.example${METADATA_PATH}`), https)).toMatchObject({ ok: false, status: 400 });
    for (const path of [`${METADATA_PATH}x`, `${METADATA_PATH}/`, METADATA_PATH.toUpperCase(), "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource%2Fmcp"]) {
      expect(classifyRequest(facts("GET", `https://h.example${path}`), https), path).toMatchObject({ ok: false, status: 404 });
    }
  });

  it("still refuses OPTIONS and HEAD on /mcp with 405 Allow: POST", () => {
    for (const method of ["OPTIONS", "HEAD"]) {
      expect(classifyRequest(facts(method, "https://h.example/mcp", "https://client.example"), https)).toMatchObject({ ok: false, status: 405, headers: { allow: "POST" } });
    }
  });
});

describe("parseConfig: the authorization server (CAD-0003)", () => {
  const keys = JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }] });
  const signing = JSON.stringify({ ...TEST_KEY.jwk, kid: TEST_KEY.kid });
  const base = { POLYPHONY_ENVIRONMENT: "production", CADENCE_ISSUER: "https://h.example/mcp", CADENCE_AUTHORIZATION_SERVER: "https://h.example/oauth", CADENCE_VERIFYING_KEYS: keys, CADENCE_SIGNING_KEY: signing, CADENCE_SERVER_NAME: "fixture-server" };

  it("reads this environment's Fermata issuer", () => {
    const c = parseConfig(base);
    expect(c.ok && c.value.authorizationServer).toBe("https://h.example/oauth");
  });

  it("names the problem, never the value: missing, unfilled, or not https://<the issuer's host>/oauth written canonically", () => {
    expect(parseConfig({ ...base, CADENCE_AUTHORIZATION_SERVER: undefined })).toEqual({ ok: false, problem: "missing-authorization-server" });
    expect(parseConfig({ ...base, CADENCE_AUTHORIZATION_SERVER: "{{oauth-issuer}}" })).toEqual({ ok: false, problem: "missing-authorization-server" });
    for (const v of ["http://h.example/oauth", "https://other.example/oauth", "https://h.example/oauth/", "https://H.example/oauth", "https://h.example/", "https://h.example:443/oauth", "https://h.example/oauth?x"]) {
      expect(parseConfig({ ...base, CADENCE_AUTHORIZATION_SERVER: v }), v).toEqual({ ok: false, problem: "bad-authorization-server" });
    }
  });

  it("requires the issuer itself to be https://<host>/mcp written canonically", () => {
    for (const v of ["http://h.example/mcp", "https://h.example/mcp/", "https://h.example/other", "https://H.example/mcp"]) {
      expect(parseConfig({ ...base, CADENCE_ISSUER: v }), v).toEqual({ ok: false, problem: "bad-issuer" });
    }
  });
});
