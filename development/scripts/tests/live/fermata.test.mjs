// FER-0004 Test plan 6: Fermata's live scenarios (development/live/fermata/
// scenarios.mjs) in OPS-0003's record shape. Each passes against a fake
// honest Fermata and fails, naming itself, against one that misbehaves in
// exactly that way; detail never carries a body or header value; the
// module imports nothing from edge/packages/testkit; the Scopes it allows
// are Counterpoint's Public set plus offline_access.
//
// The runner's ctx is OPS-0003's (not on main yet): this test gives each
// scenario { environment, host, fetch } and checks again once OPS-0003's
// runner merges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PUBLIC_SCOPES, scenarios } from "../../../live/fermata/scenarios.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const HOST = "staging.example.net";
const ORIGIN = `https://${HOST}`;
const ISSUER = `${ORIGIN}/oauth`;
const SECRET_MARK = "body-or-header-secret-text";
const UNAVAILABLE = "Signing in isn't available yet.\n";

const byId = (id) => {
  const s = scenarios.find((x) => x.id === id);
  if (!s) throw new Error(`no scenario ${id}`);
  return s;
};

/** Counterpoint's Public scopes, read from its policy table (crates/counterpoint/src/policy/table.rs). */
function counterpointPublic() {
  const text = readFileSync(join(REPO, "crates/counterpoint/src/policy/table.rs"), "utf8");
  return [...text.matchAll(/\("([a-z]+:[a-z_]+)", Reach::Public,/g)].map((m) => m[1]).sort();
}

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-mark": SECRET_MARK, ...headers } });

/** A fake honest Fermata at HOST, with `bad` naming one way to misbehave. */
function fermata(bad = null) {
  const clients = new Map();
  return async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    assert.equal(url.protocol, "https:");
    assert.equal(url.host, HOST);
    const p = url.pathname;
    if (p === "/.well-known/oauth-authorization-server/oauth") {
      const doc = {
        issuer: bad === "issuer" ? `${ORIGIN}/oauth/` : ISSUER,
        authorization_endpoint: `${ORIGIN}/oauth/authorize`,
        token_endpoint: bad === "http-url" ? `http://${HOST}/oauth/token` : `${ORIGIN}/oauth/token`,
        registration_endpoint: `${ORIGIN}/oauth/register`,
        response_types_supported: ["code"],
        code_challenge_methods_supported: bad === "plain" ? ["plain", "S256"] : ["S256"],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
        scopes_supported: bad === "private-scope" ? [...PUBLIC_SCOPES, "fugue:write", "offline_access"] : [...PUBLIC_SCOPES, "offline_access"],
      };
      return json(200, doc);
    }
    if (p === "/oauth/register" && req.method === "POST") {
      const body = await req.json();
      const id = `client-${clients.size + 1}`;
      clients.set(id, body);
      return json(201, { client_id: id, ...body });
    }
    if (p === "/oauth/authorize") {
      const q = url.searchParams;
      const client = clients.get(q.get("client_id") ?? "");
      const validRedirect = client !== undefined && client.redirect_uris.includes(q.get("redirect_uri"));
      if (bad === "authorize-location" && !validRedirect) return new Response(SECRET_MARK, { status: 302, headers: { location: `https://attacker.example.net/?${SECRET_MARK}` } });
      if (!validRedirect) return new Response("This authorization request can't be completed.\n", { status: 400, headers: { "content-type": "text/plain" } });
      if (q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) {
        const back = new URL(q.get("redirect_uri"));
        back.searchParams.set("error", "invalid_request");
        if (q.get("state")) back.searchParams.set("state", q.get("state"));
        back.searchParams.set("iss", ISSUER);
        return new Response(null, { status: 302, headers: { location: back.toString() } });
      }
      if (bad === "code-issued") {
        const back = new URL(q.get("redirect_uri"));
        back.searchParams.set("code", `${SECRET_MARK}:g:s`);
        back.searchParams.set("iss", ISSUER);
        return new Response(null, { status: 302, headers: { location: back.toString() } });
      }
      return new Response(UNAVAILABLE, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    if (p === "/oauth/token" && req.method === "POST") {
      const form = new URLSearchParams(await req.text());
      if (!clients.has(form.get("client_id") ?? "")) return json(401, { error: "invalid_client", error_description: SECRET_MARK });
      if (bad === "token-accepted") return json(200, { access_token: `${SECRET_MARK}:a:b`, token_type: "bearer", expires_in: 60 });
      return json(400, { error: "invalid_grant", error_description: `${SECRET_MARK} not valid` });
    }
    if (bad === "oidc-path" && p === "/.well-known/openid-configuration") return json(200, { issuer: ISSUER });
    return json(404, { error: "not_found" });
  };
}

const ctx = (bad) => ({ environment: "staging", host: HOST, fetch: fermata(bad) });

test("every scenario has OPS-0003's record shape: fermata.*, boundary B1, staging only, needs access, a run", () => {
  assert.ok(scenarios.length >= 5);
  const ids = new Set();
  for (const s of scenarios) {
    assert.match(s.id, /^fermata\.[a-z-]+$/);
    assert.ok(!ids.has(s.id), s.id);
    ids.add(s.id);
    assert.equal(typeof s.title, "string");
    assert.ok(s.title.length > 0);
    assert.equal(s.boundary, "B1");
    assert.deepEqual(s.environments, ["staging"]);
    assert.deepEqual(s.needs, ["access"]);
    assert.equal(typeof s.run, "function");
  }
  for (const id of ["fermata.metadata", "fermata.unserved-paths", "fermata.authorize-refused", "fermata.sign-in-unavailable", "fermata.token-refused"]) assert.ok(ids.has(id), id);
});

test("against an honest Fermata, every scenario passes", async () => {
  for (const s of scenarios) {
    const r = await s.run(ctx(null));
    assert.equal(r.ok, true, `${s.id}: ${r.detail}`);
    assert.equal(typeof r.detail, "string");
  }
});

for (const [bad, id] of [
  ["issuer", "fermata.metadata"],
  ["http-url", "fermata.metadata"],
  ["plain", "fermata.metadata"],
  ["private-scope", "fermata.metadata"],
  ["oidc-path", "fermata.unserved-paths"],
  ["authorize-location", "fermata.authorize-refused"],
  ["code-issued", "fermata.sign-in-unavailable"],
  ["token-accepted", "fermata.token-refused"],
]) {
  test(`security: given a Fermata whose fault is ${bad}, then ${id} fails`, async () => {
    const r = await byId(id).run(ctx(bad));
    assert.equal(r.ok, false, `${id} passed against ${bad}`);
    assert.ok(!r.detail.includes(SECRET_MARK), "detail carries a body or header value");
  });
}

test("security: detail never carries a body or header value, whatever the answers", async () => {
  for (const bad of [null, "issuer", "http-url", "plain", "private-scope", "oidc-path", "authorize-location", "code-issued", "token-accepted"]) {
    for (const s of scenarios) {
      const r = await s.run(ctx(bad));
      assert.ok(!r.detail.includes(SECRET_MARK), `${s.id} against ${bad}`);
      assert.ok(!/client-\d/.test(r.detail), `${s.id} against ${bad}: a client id`);
    }
  }
});

test("security: a scenario whose request fails reports it in fixed words", async () => {
  const failing = { environment: "staging", host: HOST, fetch: async () => { throw new Error(`fetch failed for https://${SECRET_MARK}.example.net`); } };
  for (const s of scenarios) {
    const r = await s.run(failing);
    assert.equal(r.ok, false, s.id);
    assert.ok(!r.detail.includes(SECRET_MARK), s.id);
  }
});

test("the Scopes the metadata scenario allows are Counterpoint's Public set, plus offline_access", () => {
  assert.deepEqual([...PUBLIC_SCOPES].sort(), counterpointPublic());
});

test("security: the scenarios import nothing from edge/packages/testkit (no test sign-in or key in the process holding CI's Access pair)", () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /testkit|@polyphony\//, file);
    for (const m of text.matchAll(/(?:import|export)[^"']*from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const spec = m[1] ?? m[2];
      if (spec.startsWith(".")) walk(resolve(dirname(file), spec));
      else assert.match(spec, /^node:/, `${file} imports ${spec}`);
    }
  };
  walk(join(REPO, "development/live/fermata/scenarios.mjs"));
});
