// CAD-0005 PR 3: production's unauthenticated smoke checks
// (development/live/production/) against an in-process production: honest,
// then wrong in one way at a time. No credential is ever sent.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { scenarios } from "../../../../live/production/index.mjs";
import { scenarios as reachability } from "../../../../live/reachability/index.mjs";
import { createHttp } from "../../../../live/lib/http.mjs";
import { METADATA_PATH } from "../../../../../edge/workers/cadence/src/domain/auth/metadata.ts";

const HOST = "example.test";
const U = (p) => `https://${HOST}${p}`;
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const text = (status, type = "text/html") => new Response("<html>page</html>", { status, headers: { "content-type": type } });

/** Production as launched: Cadence, Fermata, Overture's home page, legal pages and assets; anything else is the origin's error. */
function production(wrong = null) {
  const seen = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    seen.push({ path: u.pathname, headers: init.headers });
    const p = u.pathname;
    if (p === METADATA_PATH) return json(200, { resource: wrong === "resource" ? U("/mcpx") : U("/mcp"), authorization_servers: [U("/oauth")] });
    if (p === "/.well-known/oauth-authorization-server/oauth") return json(200, { issuer: wrong === "issuer" ? "https://elsewhere.test/oauth" : U("/oauth"), token_endpoint: wrong === "http-url" ? `http://${HOST}/oauth/token` : U("/oauth/token") });
    if (p === "/mcp") return wrong === "no-challenge" ? json(200, { jsonrpc: "2.0", id: 1, result: {} }) : json(401, { error: "no_token" }, { "www-authenticate": `Bearer resource_metadata="${U(METADATA_PATH)}"` });
    if (p.startsWith("/mcp")) return wrong === "mcpx-served" ? json(200, {}) : json(404, { error: "not_found" });
    if (p.startsWith("/.well-known/oauth-authorization-server") || p.startsWith("/.well-known/openid-configuration")) return json(404, { error: "not_found" });
    if (p === "/connect/assets") return text(404);
    if (p.startsWith("/oauth")) return wrong === "oauthx-redirect" ? new Response(null, { status: 302, headers: { location: U("/oauth") } }) : json(404, { error: "not_found" });
    if (["/privacy", "/terms"].includes(p)) return wrong === "no-privacy" && p === "/privacy" ? text(522) : text(200);
    if (["/privacy.md", "/terms.md"].includes(p)) return text(200, "text/markdown");
    if (p.startsWith("/connect/assets/")) return wrong === "no-assets" ? text(522) : text(200, "text/css");
    if (p === "/") return wrong === "no-home" ? text(522) : text(200);
    if (p === "/index.md") return wrong === "no-home-twin" ? text(404) : text(200, "text/markdown");
    if (p === "/chat" && wrong === "chat-served") return text(200);
    return text(522); // the proxied record's discard origin
  };
  return { fetch, seen };
}
const ALL = ["motif-tonic", "fermata", "cadence", "overture"];
const ctxOf = (w, deployed = ALL) => ({ env: "production", host: HOST, url: U, http: createHttp({ fetch: w.fetch, stagingHost: "staging.example.test", access: { clientId: "id", clientSecret: "secret" } }), components: { deployed, stagingOnly: [], held: [] } });
const run = async (id, w, deployed) => {
  const s = scenarios.find((x) => x.id === id);
  const ctx = ctxOf(w, deployed);
  const targets = s.targets(ctx);
  return targets.length === 0 ? "none deployed" : s.run(ctx);
};

test("given production as launched, every smoke check passes, sends no credential and writes nothing", async () => {
  const w = production();
  for (const s of scenarios) {
    assert.deepEqual(s.environments, ["production"], s.id);
    assert.deepEqual(s.needs, [], s.id);
    const r = await run(s.id, w);
    assert.equal(r.ok, true, `${s.id}: ${r.detail}`);
  }
  for (const r of w.seen) {
    assert.ok(!Object.keys(r.headers).some((h) => /^(authorization|cf-access-client-)/i.test(h)), r.path);
  }
});

test("given each wrong production, exactly the check for it fails", async () => {
  for (const [wrong, id, why] of [
    ["resource", "production.metadata", /resource is not this host's \/mcp/],
    ["issuer", "production.metadata", /issuer is not this host's \/oauth/],
    ["http-url", "production.metadata", /not https/],
    ["no-challenge", "production.mcp-challenge", /answered 200, no Bearer challenge/],
    ["mcpx-served", "production.unrouted-paths", /\/mcpx answered 200/],
    ["oauthx-redirect", "production.unrouted-paths", /\/oauthx answered 302/],
    ["no-privacy", "production.legal-pages", /\/privacy answered 522/],
    ["no-assets", "production.legal-pages", /\/connect\/assets\/\S+ answered 522/],
    ["no-home", "production.home-page", /\/ answered 522/],
    ["no-home-twin", "production.home-page", /\/index\.md answered 404/],
    ["chat-served", "production.home-page", /\/chat answered 200/],
  ]) {
    const r = await run(id, production(wrong));
    assert.equal(r.ok, false, `${wrong}: ${r.detail}`);
    assert.match(r.detail, why, wrong);
  }
});

test("given production before the release (no Worker deployed), every smoke check reports none deployed", async () => {
  for (const s of scenarios) assert.equal(await run(s.id, production(), []), "none deployed", s.id);
});

test("given a host that doesn't answer, a check fails in fixed words rather than throw", async () => {
  const down = { fetch: async () => { throw new TypeError("fetch failed: getaddrinfo ENOTFOUND example.test"); }, seen: [] };
  for (const s of scenarios) {
    const r = await run(s.id, down);
    assert.deepEqual(r, { ok: false, detail: "a request failed" }, s.id);
  }
});

test("given production as launched, production-routes checks each deployed Worker's production rows only: Overture's staging rows (/chat, /connect) are not asked to answer, and its home page is", async () => {
  const w = production();
  const s = reachability.find((x) => x.id === "reachability.production-routes");
  const r = await s.run({ ...ctxOf(w), components: { deployed: ALL, stagingOnly: ["motif-echo", "mail-capture"], held: ["motif-fugue"] } });
  assert.equal(r.ok, true, r.detail);
  for (const path of ["/", "/index.md", "/privacy", "/connect/assets", "/mcp", "/oauth"]) assert.ok(w.seen.some((x) => x.path === path), path);
  assert.match(r.detail, /overture: \/privacy answered 200/);
  assert.match(r.detail, /overture: \/ answered 200/);
  assert.doesNotMatch(r.detail, /overture: \/chat answered/);
});
