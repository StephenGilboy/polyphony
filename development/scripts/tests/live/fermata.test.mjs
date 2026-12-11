// FER-0004 Test plan 6: Fermata's live scenarios (development/live/fermata/
// scenarios.mjs) in OPS-0003's record shape. Each passes against a fake
// honest Fermata and fails, naming itself, against one that misbehaves in
// exactly that way; detail never carries a body or header value; the
// module imports nothing from edge/packages/testkit; the Scopes it allows
// are Counterpoint's Public set plus offline_access.
//
// The ctx is OPS-0003's runner contract (development/live/README.md,
// lib/main.mjs's buildContext): { env, host, hosts, url(path), http }, where
// http.request(url, { method, headers, body, withAccess }) answers
// { status, header(name), body } and carries CI's Access pair only with
// withAccess: true, only to the staging host. There is no ctx.fetch. When
// OPS-0003's development/live/lib/http.mjs is in the tree, the ctx is built
// with its createHttp over the fake; until then with contractHttp below,
// which keeps the same rules. The fake Fermata sits behind a fake Access that
// refuses any request without the pair.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MAX_CLIENT_ID_CHARS, PUBLIC_SCOPES, scenarios } from "../../../live/fermata/scenarios.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const HOST = "staging.example.net";
const ORIGIN = `https://${HOST}`;
const ISSUER = `${ORIGIN}/oauth`;
const SECRET_MARK = "body-or-header-secret-text";
const FORM = '<form method="post"><input id="email" name="email" type="email"><div class="cf-turnstile" data-sitekey="k"></div></form>';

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

const PAIR = { clientId: `${"a".repeat(32)}.access`, clientSecret: "ci-access-pair-secret-for-the-fake" };

/** OPS-0003's http.mjs rules, for when its lib isn't in the tree: https only, no redirects followed, the pair only with withAccess to the staging host exactly. */
function contractHttp({ fetch, stagingHost, access }) {
  async function request(url, { method = "GET", headers = {}, body, withAccess = false } = {}) {
    const u = new URL(url);
    if (u.protocol !== "https:") throw new Error("only https URLs are requested");
    if (Object.keys(headers).some((h) => /^cf-access-client-/i.test(h))) throw new Error("CF-Access-Client headers are set only by http.mjs");
    const h = { ...headers };
    if (withAccess) {
      if (!(u.hostname === stagingHost && u.username === "" && u.password === "" && u.port === "")) throw new Error("refusing to send an Access pair to a host other than staging's");
      h["CF-Access-Client-Id"] = access.clientId;
      h["CF-Access-Client-Secret"] = access.clientSecret;
    }
    const res = await fetch(u.href, { method, headers: h, redirect: "manual", ...(body === undefined ? {} : { body }) });
    const text = await res.text();
    return { status: res.status, header: (name) => res.headers.get(name), body: text };
  }
  return { request };
}

const OPS_HTTP = join(REPO, "development/live/lib/http.mjs");
const createHttp = existsSync(OPS_HTTP) ? (await import(pathToFileURL(OPS_HTTP).href)).createHttp : contractHttp;

/** A fake honest Fermata at HOST behind a fake Access, with `bad` naming one way to misbehave. */
function fermata(bad = null) {
  const clients = new Map();
  // The sign-in replay (FER-0003 PR 5): mailed links, their requests, and issued codes.
  const mailbox = [];
  const links = new Map();
  const codes = new Map();
  const tok = (c) => c.repeat(43);
  return async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    assert.equal(url.protocol, "https:");
    assert.equal(url.host, HOST);
    assert.equal(init.redirect ?? req.redirect, "manual", "a redirect would be followed");
    if (req.headers.get("cf-access-client-id") !== PAIR.clientId || req.headers.get("cf-access-client-secret") !== PAIR.clientSecret) {
      return new Response("Access login page", { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login" } });
    }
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
    if (p === "/_mail-capture/take" && req.method === "POST") {
      const messages = mailbox.splice(0).map((l) => ({ links: [l] }));
      return json(200, { messages });
    }
    if (p.startsWith("/oauth/link/")) {
      const l = links.get(p.slice("/oauth/link/".length));
      const sameBrowser = l !== undefined && (req.headers.get("cookie") ?? "") === l.cookie;
      if (!sameBrowser) return new Response("start again", { status: 404 });
      if (req.method === "GET") return new Response(l.used ? "used" : '<button name="decision" value="approve">', { status: l.used ? 410 : 200, headers: { "content-type": "text/html" } });
      if (l.used && bad !== "replay-reusable") return new Response("used", { status: 410 });
      l.used = true;
      const code = `${tok("C")}:${SECRET_MARK}`;
      codes.set(code, l.query);
      const back = new URL(l.query.get("redirect_uri"));
      back.searchParams.set("code", code);
      back.searchParams.set("state", l.query.get("state"));
      back.searchParams.set("iss", ISSUER);
      return new Response(null, { status: 302, headers: { location: back.toString() } });
    }
    if (p === "/oauth/authorize" && req.method === "POST") {
      const form = new URLSearchParams(await req.text());
      if (req.headers.get("origin") !== ORIGIN || form.get("cf-turnstile-response") !== "XXXX.DUMMY.TOKEN.XXXX") return new Response("refused", { status: 400 });
      const cookie = `__Host-fermata-sign-in=${tok("K")}`;
      const token = `${tok("L").slice(0, 40)}${SECRET_MARK.length}`.padEnd(43, "x");
      links.set(token, { query: url.searchParams, cookie, used: false });
      if (form.get("email") === `capture@${HOST}` && bad !== "replay-no-mail") mailbox.push(`${ORIGIN}/oauth/link/${token}`);
      return new Response("Check your inbox", { status: 200, headers: { "set-cookie": `${cookie}; Max-Age=420; Secure; HttpOnly; SameSite=Lax; Path=/` } });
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
      if (bad === "no-form") return new Response("Signing in isn't available.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
      const csp = bad === "no-turnstile-csp" ? "default-src 'none'" : "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com";
      return new Response(FORM, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": csp, "x-mark": SECRET_MARK } });
    }
    if (p === "/oauth/token" && req.method === "POST") {
      const form = new URLSearchParams(await req.text());
      if (!clients.has(form.get("client_id") ?? "")) return json(401, { error: "invalid_client", error_description: SECRET_MARK });
      if (bad === "token-accepted") return json(200, { access_token: `${SECRET_MARK}:a:b`, token_type: "bearer", expires_in: 60 });
      const q = codes.get(form.get("code") ?? "");
      if (q !== undefined && bad !== "replay-code-refused") {
        const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(form.get("code_verifier") ?? ""))).toString("base64url");
        if (form.get("grant_type") === "authorization_code" && challenge === q.get("code_challenge") && form.get("redirect_uri") === q.get("redirect_uri")) {
          codes.delete(form.get("code"));
          return json(200, { access_token: `${SECRET_MARK}:at`, refresh_token: `${SECRET_MARK}:rt`, token_type: "bearer", expires_in: 60 });
        }
      }
      return json(400, { error: "invalid_grant", error_description: `${SECRET_MARK} not valid` });
    }
    if (bad === "oidc-path" && p === "/.well-known/openid-configuration") return json(200, { issuer: ISSUER });
    return json(404, { error: "not_found" });
  };
}

/** The runner's ctx (OPS-0003's buildContext), over `fetch`. */
function ctxOver(fetch, { access = PAIR } = {}) {
  const secrets = [];
  return {
    env: "staging",
    host: HOST,
    hosts: { staging: HOST, production: null },
    url: (path) => `https://${HOST}${path}`,
    http: createHttp({ fetch, stagingHost: HOST, access }),
    components: { deployed: ["fermata", "mail-capture"], stagingOnly: [], held: [] },
    secrets,
    addSecret: (v) => secrets.push(v),
  };
}
const ctx = (bad) => ctxOver(fermata(bad));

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
  for (const id of ["fermata.metadata", "fermata.unserved-paths", "fermata.authorize-refused", "fermata.sign-in-form", "fermata.token-refused"]) assert.ok(ids.has(id), id);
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
  ["code-issued", "fermata.sign-in-form"],
  ["no-form", "fermata.sign-in-form"],
  ["no-turnstile-csp", "fermata.sign-in-form"],
  ["replay-no-mail", "fermata.sign-in-replay"],
  ["replay-reusable", "fermata.sign-in-replay"],
  ["replay-code-refused", "fermata.sign-in-replay"],
  ["token-accepted", "fermata.token-refused"],
]) {
  test(`security: given a Fermata whose fault is ${bad}, then ${id} fails`, async () => {
    const r = await byId(id).run(ctx(bad));
    assert.equal(r.ok, false, `${id} passed against ${bad}`);
    assert.ok(!r.detail.includes(SECRET_MARK), "detail carries a body or header value");
  });
}

test("security: detail never carries a body or header value, whatever the answers", async () => {
  for (const bad of [null, "issuer", "http-url", "plain", "private-scope", "oidc-path", "authorize-location", "code-issued", "no-form", "no-turnstile-csp", "replay-reusable", "replay-code-refused", "token-accepted"]) {
    for (const s of scenarios) {
      const r = await s.run(ctx(bad));
      assert.ok(!r.detail.includes(SECRET_MARK), `${s.id} against ${bad}`);
      assert.ok(!/client-\d/.test(r.detail), `${s.id} against ${bad}: a client id`);
    }
  }
});

test("security: a scenario whose request fails reports it in fixed words", async () => {
  const failing = ctxOver(async () => { throw new Error(`fetch failed for https://${SECRET_MARK}.example.net`); });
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

test("the ctx has OPS-0003's shape and no fetch: a scenario reaches Fermata only through ctx.http.request", async () => {
  for (const s of scenarios) {
    const c = ctx(null);
    const sent = [];
    const request = c.http.request;
    c.http = { request: (url, init) => (sent.push(init?.withAccess), request(url, init)) };
    assert.equal("fetch" in c, false);
    const r = await s.run(c);
    assert.equal(r.ok, true, `${s.id}: ${r.detail}`);
    assert.ok(sent.length > 0, `${s.id} made no request`);
    assert.ok(sent.every((w) => w === true), `${s.id}: every request asks for the Access pair (withAccess: true)`);
  }
});

test("security: given no Access pair, Access refuses every request and every scenario fails in fixed words", async () => {
  const noPair = ctxOver(fermata(null), { access: { clientId: "x".repeat(32), clientSecret: SECRET_MARK } });
  for (const s of scenarios) {
    const r = await s.run(noPair);
    assert.equal(r.ok, false, s.id);
    assert.ok(!r.detail.includes(SECRET_MARK), s.id);
  }
});

test("the over-long client id the authorize scenario sends is just past Fermata's own bound (MAX_CHARS.client_id)", async () => {
  const { MAX_CHARS } = await import(pathToFileURL(join(REPO, "edge/workers/fermata/src/domain/audit/audit.ts")).href);
  assert.equal(MAX_CLIENT_ID_CHARS, MAX_CHARS.client_id);
});

test("security: the sign-in replay registers every link, cookie, code and token with the redactor before reporting", async () => {
  const c = ctx(null);
  const r = await byId("fermata.sign-in-replay").run(c);
  assert.equal(r.ok, true, r.detail);
  const all = c.secrets.join("\n");
  for (const part of ["/oauth/link/", "__Host-fermata-sign-in=", ":at", ":rt", "CCCC"]) assert.ok(all.includes(part), part);
});

test("given no capture store deployed, the sign-in replay has nothing to target", async () => {
  const c = ctx(null);
  c.components = { deployed: ["fermata"], stagingOnly: [], held: [] };
  assert.deepEqual(await byId("fermata.sign-in-replay").targets(c), []);
  assert.deepEqual(await byId("fermata.sign-in-replay").targets(ctx(null)), ["fermata", "mail-capture"]);
});
