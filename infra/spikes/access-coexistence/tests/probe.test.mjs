// INFRA-0005: the OQ-14 probe Worker under node (the runtime module stubbed,
// tests/stub/hooks.mjs), with a JWT signed by a key made here standing in
// for Access. Security scenarios first (D-35).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeProbe } from "../worker/probe.mjs";

const TEAM = "https://team.example.test";
const AUD = "aud-staging";
const HOST = "https://staging.example.test";
const SENTINEL = `sentinel-${Math.random().toString(36).slice(2)}`;

const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const other = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", keys.publicKey)), kid: "k1" };
async function jwt(claims, key = keys.privateKey, kid = "k1") {
  const now = Math.floor(Date.now() / 1000);
  const body = `${enc({ alg: "RS256", kid })}.${enc({ iss: TEAM, aud: [AUD], exp: now + 300, nbf: now - 5, ...claims })}`;
  const sig = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(body))).toString("base64url");
  return `${body}.${sig}`;
}
const serviceJwt = () => jwt({ common_name: "ci.access", sub: "" });

function kv() {
  const m = new Map();
  return {
    async get(k, o) { const v = m.get(k); if (v === undefined) return null; return (o === "json" || o?.type === "json") ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix = "" } = {}) { return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
  };
}
function probe() {
  const logs = [];
  const w = makeProbe({ jwks: () => async () => ({ keys: [jwk] }), log: (r) => logs.push(JSON.stringify(r)) });
  const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, PROBE_ORIGIN: HOST, OAUTH_KV: kv() };
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const call = (path, init = {}) => w.fetch(new Request(`${HOST}${path}`, { redirect: "manual", ...init }), env, ctx);
  return { call, logs };
}

// ---------------------------------------------------------------- security

test("security: given a request with no Access JWT, or a forged, wrong-audience or expired one, the probe refuses it and records why", async () => {
  const { call, logs } = probe();
  const cases = [
    [null, "absent"],
    [await jwt({}, other.privateKey), "signature"],
    [await jwt({ aud: ["someone-else"] }), "audience"],
    [await jwt({ iss: "https://evil.example.test" }), "issuer"],
    [await jwt({ exp: Math.floor(Date.now() / 1000) - 10 }), "expired"],
    ["not.a.jwt", "malformed"],
  ];
  for (const [token, reason] of cases) {
    const headers = token ? { "cf-access-jwt-assertion": token } : {};
    const res = await call("/mcp", { method: "POST", headers, body: "{}" });
    assert.equal(res.status, 403, reason);
    assert.equal(JSON.parse(logs.at(-1)).jwt.reason, reason);
  }
});

test("security: given headers carrying secrets, the record holds their presence and never a value", async () => {
  const { call, logs } = probe();
  await call("/.well-known/oauth-authorization-server", { headers: {
    "cf-access-jwt-assertion": await jwt({ common_name: SENTINEL }),
    "cf-access-client-id": `${SENTINEL}-id`, "cf-access-client-secret": `${SENTINEL}-secret`,
    authorization: `Bearer ${SENTINEL}`, cookie: `CF_Authorization=${SENTINEL}`,
  } });
  const line = logs.at(-1);
  assert.ok(!line.includes(SENTINEL), line);
  const r = JSON.parse(line);
  assert.deepEqual(r.headers, { cf_access_client_id: true, cf_access_client_secret: true, authorization: true, cf_authorization_cookie: true });
  assert.equal(r.jwt.kind, "service_token");
  assert.equal(r.common_name_equals_client_id, false);
});

test("given a service token's JWT whose common_name is the client id that arrived, the record says they are equal (what CAD-0010 keys on)", async () => {
  const { call, logs } = probe();
  await call("/.well-known/oauth-protected-resource/mcp", { headers: { "cf-access-jwt-assertion": await serviceJwt(), "cf-access-client-id": "ci.access", "cf-access-client-secret": "x" } });
  const r = JSON.parse(logs.at(-1));
  assert.equal(r.jwt.verified, true);
  assert.equal(r.common_name_equals_client_id, true);
});

// -------------------------------------------------------------- acceptance

test("given a verified Access JWT on every request, an MCP client completes discovery, registration, PKCE authorization, the token request and tools/list on D-44's paths", async () => {
  const { call, logs } = probe();
  const h = { "cf-access-jwt-assertion": await serviceJwt(), "cf-access-client-id": "ci.access", "cf-access-client-secret": "x" };

  const prm = await call("/.well-known/oauth-protected-resource/mcp", { headers: h });
  assert.equal(prm.status, 200);
  const unauth = await call("/mcp", { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) });
  assert.equal(unauth.status, 401, "the MCP endpoint challenges without a bearer token");
  assert.match(unauth.headers.get("www-authenticate") ?? "", /resource_metadata=/);

  const asm = await (await call("/.well-known/oauth-authorization-server", { headers: h })).json();
  assert.ok(asm.code_challenge_methods_supported.includes("S256"));
  assert.equal(new URL(asm.authorization_endpoint).pathname, "/oauth/authorize");
  assert.equal(new URL(asm.token_endpoint).pathname, "/oauth/token");

  const reg = await call(new URL(asm.registration_endpoint).pathname, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:8976/callback"], token_endpoint_auth_method: "none", client_name: "probe-test" }) });
  assert.equal(reg.status, 201);
  const client = await reg.json();

  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: "http://127.0.0.1:8976/callback", code_challenge: challenge, code_challenge_method: "S256", scope: "probe", state: "s1", resource: `${HOST}/mcp` });
  const auth = await call(`/oauth/authorize?${q}`, { headers: h });
  assert.equal(auth.status, 302);
  const code = new URL(auth.headers.get("location")).searchParams.get("code");
  assert.ok(code);

  const tok = await call("/oauth/token", { method: "POST", headers: { ...h, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: "http://127.0.0.1:8976/callback", client_id: client.client_id, code_verifier: verifier, resource: `${HOST}/mcp` }) });
  assert.equal(tok.status, 200);
  const { access_token } = await tok.json();

  const list = await call("/mcp", { method: "POST", headers: { ...h, authorization: `Bearer ${access_token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).result.tools[0].name, "probe_noop");

  const paths = logs.map((l) => JSON.parse(l).path);
  for (const p of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server", "/oauth/authorize", "/oauth/token", "/mcp"]) assert.ok(paths.includes(p), p);
  assert.ok(logs.every((l) => JSON.parse(l).headers.cf_access_client_id), "every step recorded the headers' presence");
  assert.ok(!logs.join("\n").includes(access_token), "no token value in any record");
});
