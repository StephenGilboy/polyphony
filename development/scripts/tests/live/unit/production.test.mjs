// CAD-0005 PR 3: production's unauthenticated smoke checks
// (development/live/production/) against an in-process production: honest,
// then wrong in one way at a time. No credential is ever sent.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { scenarios } from "../../../../live/production/index.mjs";
import { ROBOTS } from "../../../../live/overture/robots.mjs";
import { NO_SUCH_DRAFT } from "../../../../live/overture/draft.mjs";
import { noSuchDraft } from "./draft-page.mjs";
import { PICTURE_PATH, headFor, linkFor, pictureAnswer } from "./page-head.mjs";
import { scenarios as routes } from "../../../../live/routes/index.mjs";
import { createHttp } from "../../../../live/lib/http.mjs";
import { METADATA_PATH } from "../../../../../edge/workers/cadence/src/domain/auth/metadata.ts";

const HOST = "example.test";
const U = (p) => `https://${HOST}${p}`;
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
// Overture sets X-Content-Type-Options on its pages and its 404s (a staging probe, PLAT-0020); the origin's 522 page doesn't.
/** One of Overture's pages with its head, or a twin with its header (OVT-0016). */
const page = (path, wrong) => new Response(wrong === "no-head" ? "<head></head>" : headFor(wrong === "other-canonical" ? "elsewhere.test" : HOST, path), { status: 200, headers: { "x-content-type-options": "nosniff", ...(wrong === "no-twin-link" ? {} : linkFor(HOST, path)) } });
const text = (status, type = "text/html") => new Response("<html>page</html>", { status, headers: { "content-type": type, ...(status === 522 ? {} : { "x-content-type-options": "nosniff" }) } });

/** Production as launched: Cadence, Fermata, Overture's home page, legal pages and assets; anything else is the origin's error. */
function production(wrong = null, { fugue = false, repertoire = false } = {}) {
  const seen = [];
  // FUG-0011: with Fugue released, Cadence and Fermata offer its two Public scopes too (D-379).
  // REP-0010: with Repertoire released, its two Public scopes, never repertoire:curate.
  // CAD-0008: Cadence's own cadence:read always (D-433).
  const scopes = ["cadence:read", ...(fugue ? ["fugue:read", "fugue:respond"] : []), ...(repertoire ? ["repertoire:join", "repertoire:read"] : []), "tonic:read"];
  const fetch = async (url, init) => {
    const u = new URL(url);
    seen.push({ path: u.pathname, headers: init.headers, body: init.body });
    const p = u.pathname;
    if (p === METADATA_PATH) return json(200, { resource: wrong === "resource" ? U("/mcpx") : U("/mcp"), authorization_servers: [wrong === "other-server" ? "https://elsewhere.test/oauth" : U("/oauth")], scopes_supported: wrong === "cadence-dormant-scope" ? ["antiphon:send", ...scopes] : wrong === "cadence-no-respond" ? scopes.filter((x) => x !== "fugue:respond") : wrong === "cadence-curate" ? [...scopes, "repertoire:curate"] : wrong === "cadence-own-missing" ? scopes.filter((x) => x !== "cadence:read") : wrong === "cadence-own-private" ? [...scopes, "cadence:read_private"] : scopes }, { "x-content-type-options": "nosniff" });
    if (p === "/.well-known/oauth-authorization-server/oauth") return json(200, { issuer: wrong === "issuer" ? "https://elsewhere.test/oauth" : U("/oauth"), token_endpoint: wrong === "http-url" ? `http://${HOST}/oauth/token` : U("/oauth/token"), scopes_supported: wrong === "fermata-dormant-scope" ? ["antiphon:send", ...scopes, "offline_access"] : wrong === "fermata-private" ? [...scopes, "fugue:write", "offline_access"] : wrong === "fermata-no-tonic" ? ["offline_access"] : [...scopes, "offline_access"] });
    if (p === "/mcp") return wrong === "no-challenge" ? json(200, { jsonrpc: "2.0", id: 1, result: {} }) : json(401, { error: "no_token" }, { "www-authenticate": `Bearer resource_metadata="${U(METADATA_PATH)}"` });
    if (p.startsWith("/mcp")) return wrong === "mcpx-served" ? json(200, {}) : json(404, { error: "not_found" });
    if (p.startsWith("/.well-known/oauth-authorization-server") || p.startsWith("/.well-known/openid-configuration")) return json(404, { error: "not_found" });
    if (p === "/connect/assets") return text(404);
    if (p === "/oauth/confirm" && wrong === "confirm-open") return text(200);
    if (p === "/oauth/confirm" && wrong === "confirm-own-404") return json(404, { error: "owner_pages_off" });
    if (p.startsWith("/oauth")) return wrong === "oauthx-redirect" ? new Response(null, { status: 302, headers: { location: U("/oauth") } }) : json(404, { error: "not_found" });
    if (["/privacy", "/terms"].includes(p)) return wrong === "no-privacy" && p === "/privacy" ? text(522) : page(p, wrong);
    if (["/privacy.md", "/terms.md"].includes(p)) return page(p, wrong);
    if (p === PICTURE_PATH && !["no-assets", "text-picture"].includes(wrong)) return pictureAnswer({ "x-content-type-options": "nosniff" });
    if (p.startsWith("/connect/assets/")) return wrong === "no-assets" ? text(522) : text(200, "text/css");
    if (p === "/") return wrong === "no-home" ? text(522) : new Response(`${headFor(HOST, p)}<main>a page</main>`, { status: 200, headers: { "content-type": "text/html", "x-content-type-options": "nosniff", "polyphony-home-source": "page" } });
    if (p === "/index.md") return wrong === "no-home-twin" ? text(404) : page(p, wrong);
    if (p === "/robots.txt") {
      if (wrong === "no-robots") return text(522);
      // Cloudflare's managed robots.txt, turned on in the zone, goes in front of the site's own.
      const body = wrong === "managed-robots" ? `# BEGIN Cloudflare Managed content\n${ROBOTS}` : wrong === "robots-disallow" ? ROBOTS.replace("Allow: /", "Disallow: /") : ROBOTS;
      return new Response(body, { status: 200, headers: { "content-type": wrong === "robots-html" ? "text/html" : "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } });
    }
    if (p === "/connect" && wrong === "connect-served") return text(200);
    // The Pages (OVT-0011): Overture answers its own 404 for the bare path.
    if (p.startsWith("/pages")) return new Response("Not found.\n", { status: 404, headers: { "content-type": "text/plain", "x-content-type-options": "nosniff" } });
    // A draft's page (FUG-0019), as Overture's own code writes it.
    if (p === NO_SUCH_DRAFT) return wrong === "no-draft-page" ? text(404, "text/plain; charset=utf-8") : noSuchDraft(wrong === "draft-kept" ? { "cache-control": "public, max-age=60" } : {});
    // The chat (OVT-0007 PR 4): the configured page with production's widget; no session, no turn; the dummy token refused.
    const nosniff = { "x-content-type-options": "nosniff" };
    if (p === "/chat") {
      if (wrong === "no-chat") return text(522);
      const key = wrong === "chat-test-sitekey" ? "1x00000000000000000000AA" : "0x4AAAAAAAreal-sitekey";
      const csp = wrong === "chat-page-csp" ? "default-src 'none'; script-src 'self'" : "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com";
      return new Response(`${headFor(HOST, p)}<main><form><textarea id="chat-question"></textarea><div class="cf-turnstile" data-sitekey="${key}"></div></form></main>`, { status: 200, headers: { "content-type": "text/html", "content-security-policy": csp, ...nosniff } });
    }
    if (p === "/chat/turn") return wrong === "chat-turn-open" ? new Response("event: text\ndata: hi\n\n", { status: 200, headers: { "content-type": "text/event-stream", ...nosniff } }) : json(401, { error: "session" }, nosniff);
    if (p === "/chat/session" && wrong === "chat-cloudflare-cookie") return json(403, { error: "human" }, { "set-cookie": "__cf_bm=fixture; Path=/; Secure; HttpOnly", ...nosniff });
    if (p === "/chat/session" && wrong === "chat-dummy-cookie") return json(403, { error: "human" }, { "set-cookie": "__Host-overture-chat=v1.x; HttpOnly; Secure; SameSite=Strict; Path=/", ...nosniff });
    if (p === "/chat/session") return wrong === "chat-dummy-accepted" ? json(200, { ok: true }, { "set-cookie": "__Host-overture-chat=v1.x; HttpOnly; Secure; SameSite=Strict; Path=/", ...nosniff }) : json(403, { error: "human" }, nosniff);
    return text(404, "text/plain; charset=utf-8"); // D-425: every other path is Overture's 404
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
    ["other-server", "production.metadata", /authorization_servers is not exactly/],
    ["resource", "production.metadata", /resource is not this host's \/mcp/],
    ["issuer", "production.metadata", /issuer is not this host's \/oauth/],
    ["http-url", "production.metadata", /not https/],
    ["cadence-dormant-scope", "production.metadata", /Cadence's scopes_supported is not exactly/],
    ["cadence-own-missing", "production.metadata", /Cadence's scopes_supported is not exactly/],
    ["cadence-own-private", "production.metadata", /Cadence's scopes_supported is not exactly/],
    ["fermata-dormant-scope", "production.metadata", /Fermata's scopes_supported is not exactly/],
    ["fermata-no-tonic", "production.metadata", /Fermata's scopes_supported is not exactly/],
    ["no-challenge", "production.mcp-challenge", /answered 200, no Bearer challenge/],
    ["mcpx-served", "production.unrouted-paths", /\/mcpx answered 200/],
    ["oauthx-redirect", "production.unrouted-paths", /\/oauthx answered 302/],
    ["confirm-open", "production.owner-pages-closed", /a GET of \/oauth\/confirm answered 200/],
    ["confirm-own-404", "production.owner-pages-closed", /answered 404, but not as a path Fermata doesn't serve does/],
    ["no-privacy", "production.legal-pages", /\/privacy answered 522/],
    ["no-assets", "production.legal-pages", /\/connect\/assets\/\S+ answered 522/],
    ["no-home", "production.home-page", /\/ answered 522/],
    ["no-home-twin", "production.home-page", /\/index\.md answered 404/],
    ["connect-served", "production.unrouted-paths", /\/connect answered 200/],
    ["no-robots", "production.robots", /^\/robots\.txt answered 522$/],
    ["managed-robots", "production.robots", /^\/robots\.txt answered 200, but not with Overture's own text/],
    ["robots-disallow", "production.robots", /not with Overture's own text/],
    ["robots-html", "production.robots", /not as text\/plain/],
    ["no-draft-page", "production.draft-link", /answered 404, but not with the draft page's own words$/],
    ["draft-kept", "production.draft-link", /answered 404, but it may be kept or changed on its way/],
    ["no-head", "production.page-heads", /\/privacy came with 0 canonical addresses, no single og:title/],
    ["other-canonical", "production.page-heads", /\/privacy came with a canonical address that isn't its own, an og:url that isn't its own address/],
    ["no-twin-link", "production.page-heads", /\/privacy\.md doesn't name its page as canonical/],
    ["no-assets", "production.page-heads", /^the picture \/ names came with status 522; the site's own picture came with status 522$/],
    ["text-picture", "production.page-heads", /^the picture \/ names came with another type than image\/png; the site's own picture came with another type than image\/png$/],
    ["no-privacy", "production.page-heads", /\/privacy came with status 522/],
    ["no-chat", "production.chat", /^\/chat answered 522/],
    ["chat-test-sitekey", "production.chat", /a Cloudflare test sitekey/],
    ["chat-page-csp", "production.chat", /its CSP doesn't allow Turnstile's script/],
    ["chat-turn-open", "production.chat", /a turn with no session answered 200/],
    ["chat-dummy-accepted", "production.chat", /the dummy token answered 200 \(none\) with a cookie/],
    ["chat-dummy-cookie", "production.chat", /the dummy token answered 403 \(human\) with a cookie/],
  ]) {
    const r = await run(id, production(wrong));
    assert.equal(r.ok, false, `${wrong}: ${r.detail}`);
    assert.match(r.detail, why, wrong);
  }
});

test("security: given metadata that is wrong in a way no earlier version explains, the failure is final; an old list of live Scopes or a missing document isn't (FU-1073)", async () => {
  for (const [wrong, final] of [
    ["other-server", true], ["resource", true], ["issuer", true], ["http-url", true], ["cadence-own-private", true], ["fermata-private", true],
    ["cadence-dormant-scope", undefined], ["cadence-own-missing", undefined], ["fermata-dormant-scope", undefined], ["fermata-no-tonic", undefined],
  ]) {
    const r = await run("production.metadata", production(wrong));
    assert.deepEqual([r.ok, r.final], [false, final], `${wrong}: ${r.detail}`);
  }
  const gone = await run("production.metadata", { fetch: async () => new Response("Not found.", { status: 404 }), seen: [] });
  assert.deepEqual([gone.ok, gone.final], [false, undefined]);
});

test("given production with Fugue released (FUG-0011), the metadata check passes when both offer fugue:read and fugue:respond, and fails when either is missing or Fugue's scopes are offered before it deploys", async () => {
  const withFugue = [...ALL, "motif-fugue"];
  const r = await run("production.metadata", production(null, { fugue: true }), withFugue);
  assert.equal(r.ok, true, r.detail);
  const missing = await run("production.metadata", production("cadence-no-respond", { fugue: true }), withFugue);
  assert.equal(missing.ok, false);
  assert.match(missing.detail, /Cadence's scopes_supported is not exactly/);
  const early = await run("production.metadata", production(null, { fugue: true }), ALL);
  assert.equal(early.ok, false, "Fugue's scopes offered while Fugue isn't deployed");
  const stale = await run("production.metadata", production(null), withFugue);
  assert.equal(stale.ok, false, "Fugue deployed but its scopes not offered");
});

test("given production with Repertoire released (REP-0010), the metadata check passes when both offer repertoire:read and repertoire:join, and fails when they are missing, offered before it deploys, or joined by repertoire:curate", async () => {
  const released = [...ALL, "motif-fugue", "motif-repertoire"];
  const both = { fugue: true, repertoire: true };
  const r = await run("production.metadata", production(null, both), released);
  assert.equal(r.ok, true, r.detail);
  const stale = await run("production.metadata", production(null, { fugue: true }), released);
  assert.equal(stale.ok, false, "Repertoire deployed but its scopes not offered");
  const early = await run("production.metadata", production(null, both), [...ALL, "motif-fugue"]);
  assert.equal(early.ok, false, "Repertoire's scopes offered while it isn't deployed");
  const curate = await run("production.metadata", production("cadence-curate", both), released);
  assert.equal(curate.ok, false, "a Private scope offered to everyone");
  assert.match(curate.detail, /Cadence offers a scope outside the Public set; Cadence's scopes_supported is not exactly/);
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

test("given production as launched, every production route scenario passes: each deployed Worker's production rows answer (the chat's too, OVT-0007), and Overture's staging-only rows are asked only to see its 404 (D-425)", async () => {
  const w = production();
  const ctx = { ...ctxOf(w), components: { deployed: ALL, stagingOnly: ["motif-echo", "mail-capture"], held: ["motif-fugue"] } };
  for (const s of routes.filter((x) => x.environments.includes("production"))) {
    const r = await s.run(ctx);
    assert.equal(r.ok, true, `${s.id}: ${r.detail}`);
  }
  for (const path of ["/", "/index.md", "/privacy", "/robots.txt", "/connect/assets", "/chat", "/mcp", "/oauth"]) assert.ok(w.seen.some((x) => x.path === path), path);
  for (const path of ["/connect", "/llms.txt"]) assert.equal(w.seen.filter((x) => x.path === path).length, 1, path);
  const served = { ...w, fetch: async (url, init) => (new URL(url).pathname === "/llms.txt" ? new Response("page", { status: 200, headers: { "x-content-type-options": "nosniff" } }) : w.fetch(url, init)) };
  const r = await routes.find((x) => x.id === "routes.production-overture-outside-exact").run({ ...ctxOf(served), components: ctx.components });
  assert.equal(r.ok, false, "a staging-only page served on production fails");
  for (const s of w.seen) assert.ok(!Object.keys(s.headers ?? {}).some((h) => /^cf-access/i.test(h)), s.path);
});

test("given production's chat, the smoke check posts only a session-less turn and the dummy token, same-origin JSON, and never a real token or a cookie", async () => {
  const w = production();
  const r = await run("production.chat", w);
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual(w.seen.map((x) => x.path), ["/chat", "/chat/turn", "/chat/session"]);
  for (const x of w.seen.slice(1)) {
    assert.equal(x.headers.origin, `https://${HOST}`);
    assert.equal(x.headers["content-type"], "application/json");
    assert.ok(!Object.keys(x.headers).some((h) => /^cookie$/i.test(h)), x.path);
  }
  const cf = await run("production.chat", production("chat-cloudflare-cookie"));
  assert.equal(cf.ok, true, `a cookie of Cloudflare's own is not a session: ${cf.detail}`);
  assert.equal(w.seen.at(-1).body, JSON.stringify({ turnstile: "XXXX.DUMMY.TOKEN.XXXX" }), "the session post carries only Cloudflare's dummy token");
  assert.doesNotMatch(r.detail, /real-sitekey|example\.test/);
});
