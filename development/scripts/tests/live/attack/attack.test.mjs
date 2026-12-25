// FER-0006: the attack chain's scenarios (development/live/attack/). Each
// passes against a fake honest staging (Fermata, Cadence and the capture
// store, behind a fake Access) and fails, naming itself, against one that
// gives in exactly where it attacks; no detail repeats a secret; on a run
// that may not send mail every scenario is "none deployed"; and when no
// Sign-in mail arrives (the hourly budget) every one passes with a WARNING,
// but the audience check, which fails: production wasn't asked (FU-640).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildContext } from "../../../../live/lib/main.mjs";
import { runScenarios, select, parseSelector } from "../../../../live/lib/runner.mjs";
import { OTHER_REDIRECT_URI, attackChain, scenarios } from "../../../../live/attack/scenarios.mjs";
import { REDIRECT_URI } from "../../../../live/fermata/scenarios.mjs";

const HOST = "staging.example.test";
const PROD = "example.test";
const ORIGIN = `https://${HOST}`;
const MARK = "attack-secret-mark";
const COMPONENTS = { components: ["cadence", "fermata", "mail-capture", "motif-echo"], stagingOnly: [], held: [] };
const PAIR = { CF_ACCESS_CLIENT_ID: `${"c".repeat(32)}.access`, CF_ACCESS_CLIENT_SECRET: "cfast_attack-test-pair-secret" };

const b64 = (buf) => Buffer.from(buf).toString("base64url");
let n = 0;
const fresh = (kind) => `${kind}${MARK}${(n++).toString().padStart(6, "0")}${"x".repeat(20)}`;

/** A fake honest staging; `bad` names the one way it gives in. */
function fakeStaging({ bad = null, mail = true } = {}) {
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
  const clients = new Map();
  const mailbox = [];
  const links = new Map();
  const codes = new Map();
  const grants = new Map();
  const access = new Map();
  const seen = [];

  // The library's rotation: presenting the current token moves it to previous; presenting the
  // previous one (its grace for a lost response) keeps it there. Fermata retires what is spent:
  // the old previous, or after a grace use the current and the presented one (FU-730).
  const issue = (g, presented = null) => {
    const at = fresh("at");
    const rt = fresh("rt");
    access.set(at, g);
    if (presented !== null && presented === g.previous) {
      g.retired.add(g.current);
      if (bad !== "retired-accepted") g.retired.add(presented);
    } else {
      if (g.previous !== null) g.retired.add(g.previous);
      g.previous = g.current;
    }
    g.current = rt;
    return { access_token: at, refresh_token: rt, token_type: "bearer", expires_in: 60 };
  };

  async function fermata(req, url) {
    const p = url.pathname;
    if (p === "/oauth/register" && req.method === "POST") {
      const body = await req.json();
      const id = `client-${clients.size + 1}`;
      clients.set(id, body);
      return json(201, { client_id: id });
    }
    if (p === "/_mail-capture/take" && req.method === "POST") return json(200, { messages: mailbox.splice(0).map((l) => ({ receivedAt: 1, links: [l] })) });
    if (p === "/oauth/authorize" && req.method === "POST") {
      const form = new URLSearchParams(await req.text());
      if (req.headers.get("origin") !== ORIGIN || form.get("cf-turnstile-response") !== "XXXX.DUMMY.TOKEN.XXXX") return new Response("refused", { status: 400 });
      const cookie = `__Host-fermata-sign-in=${b64(createHash("sha256").update(fresh("k")).digest())}`;
      const token = fresh("L");
      links.set(token, { query: url.searchParams, cookie, used: false });
      if (mail) mailbox.push(`${ORIGIN}/oauth/link/${token}`);
      return new Response("Check your inbox", { status: 200, headers: { "set-cookie": `${cookie}; Max-Age=420; Secure; HttpOnly; SameSite=Lax; Path=/` } });
    }
    if (p.startsWith("/oauth/link/")) {
      const l = links.get(p.slice("/oauth/link/".length));
      const same = l !== undefined && ((req.headers.get("cookie") ?? "") === l.cookie || bad === "link-any-browser");
      const headers = { "content-type": "text/html", "cache-control": bad === "consent-cacheable" ? "private" : "no-store", "content-security-policy": bad === "consent-frameable" ? "default-src 'none'" : "default-src 'none'; frame-ancestors 'none'" };
      if (req.method === "POST" && req.headers.get("origin") !== ORIGIN && bad !== "consent-cross-origin") return new Response("Cross-site requests are refused.\n", { status: 403 });
      if (!same) return new Response("Open this link where you asked for it", { status: 403, headers });
      if (req.method === "GET") return new Response(`<p>live-check.example.com</p>${bad === "consent-name-unsaid" ? "" : "<p>This app chose its own name, and nobody has checked it.</p>"}<button name="decision" value="approve">${MARK}`, { status: 200, headers });
      if (l.used) return new Response("used", { status: 410 });
      // FER-0017: an approval says which page it came from, and this Visitor's page asks nothing.
      if (new URLSearchParams(await req.text()).get("page") !== "plain") return new Response("This page has changed.", { status: 409, headers });
      l.used = true;
      const code = fresh("code");
      codes.set(code, { query: l.query, used: false });
      const back = new URL(l.query.get("redirect_uri"));
      back.searchParams.set("code", code);
      back.searchParams.set("state", l.query.get("state"));
      if (bad !== "no-iss") back.searchParams.set("iss", `${ORIGIN}/oauth`);
      return new Response(null, { status: 302, headers: { location: back.toString() } });
    }
    if (p === "/oauth/grants") {
      const list = bad === "bearer-session" && (req.headers.get("authorization") ?? "").startsWith("Bearer ") ? '<form action="/oauth/grants/revoke">' : "";
      return new Response(`<form><input name="email"></form>${list}`, { status: 200, headers: { "content-type": "text/html" } });
    }
    if (p === "/oauth/token" && req.method === "POST") {
      const f = new URLSearchParams(await req.text());
      const grantType = f.get("grant_type");
      if (grantType === null && f.get("token") !== null) return new Response(null, { status: 200 });
      if (!clients.has(f.get("client_id") ?? "")) return json(401, { error: "invalid_client" });
      if (grantType === "authorization_code") {
        const c = codes.get(f.get("code") ?? "");
        if (c === undefined) return json(400, { error: "invalid_grant" });
        const g = c.grant;
        const otherClient = f.get("client_id") !== c.query.get("client_id");
        if (c.used && bad !== "code-replayable" && !(bad === "code-replayable-by-other-client" && otherClient)) {
          if (g) g.ended = true;
          return json(400, { error: "invalid_grant" });
        }
        if (otherClient && bad !== "code-replayable-by-other-client") return json(400, { error: "invalid_grant" });
        if (f.get("redirect_uri") !== c.query.get("redirect_uri") && bad !== "code-any-redirect") return json(400, { error: "invalid_grant" });
        const challenge = b64(createHash("sha256").update(f.get("code_verifier") ?? "").digest());
        if (challenge !== c.query.get("code_challenge")) return json(400, { error: "invalid_grant" });
        c.used = true;
        c.grant = c.grant ?? { current: null, previous: null, retired: new Set(), ended: false, client: c.query.get("client_id") };
        grants.set(c.grant, true);
        return json(200, issue(c.grant));
      }
      if (grantType === "refresh_token") {
        const t = f.get("refresh_token") ?? "";
        const g = [...grants.keys()].find((x) => x.current === t || x.previous === t || x.retired.has(t));
        if (g === undefined || g.ended) return json(400, { error: "invalid_grant" });
        if (f.get("resource") !== null && f.get("resource") !== `${ORIGIN}/mcp` && bad !== "any-resource") return json(400, { error: "invalid_target" });
        if (g.retired.has(t) && bad !== "retired-accepted") {
          if (bad !== "reuse-undetected") g.ended = true;
          // Ends the Grant but still answers with tokens: only the third-time check can see it.
          if (bad === "spent-grace-issues") return json(200, { access_token: fresh("at"), refresh_token: fresh("rt"), token_type: "bearer", expires_in: 60 });
          return json(400, { error: "invalid_grant" });
        }
        return json(200, issue(g, t));
      }
      return json(400, { error: "unsupported_grant_type" });
    }
    return json(404, { error: "not_found" });
  }

  function cadence(req) {
    const auth = req.headers.get("authorization") ?? "";
    const g = access.get(auth.replace(/^Bearer /, ""));
    if (g === undefined || (g.ended && bad !== "cadence-honours-after-reuse")) return json(401, { error: "invalid_token" }, { "www-authenticate": 'Bearer error="invalid_token"' });
    return json(200, { jsonrpc: "2.0", id: 3, result: { content: [{ type: "text", text: "Polo" }] } });
  }

  async function fetch(input, init = {}) {
    const req = new Request(input, init);
    const url = new URL(req.url);
    seen.push({ url: req.url, headers: Object.fromEntries(req.headers) });
    if (url.hostname === PROD) {
      if (bad === "production-takes-staging") return json(200, { jsonrpc: "2.0", id: 1, result: { tools: [] } });
      if (bad === "production-redirects") return new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login" } });
      if (bad === "production-silent") throw new TypeError("fetch failed");
      if (bad === "production-no-worker") return new Response("error code: 522", { status: 522 });
      if (bad === "production-unavailable") return json(503, { error: "unavailable" });
      if (bad === "production-never-read-it") return json(401, { error: "no_token" }, { "www-authenticate": "Bearer" });
      return json(401, { error: "invalid_token" }, { "www-authenticate": 'Bearer error="invalid_token"' });
    }
    if (url.hostname !== HOST) throw new TypeError("no such host");
    if (req.headers.get("cf-access-client-id") !== PAIR.CF_ACCESS_CLIENT_ID) return new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login" } });
    if (url.pathname === "/mcp") return cadence(req);
    return fermata(req, url);
  }
  return { fetch, seen };
}

/** Runs every attack scenario against `world` on a run that may send mail; answers the results by id and the secrets registered. */
async function attack(world, { signInMail = true, production = true } = {}) {
  const secrets = [];
  const vars = { POLYPHONY_STAGING_HOST: HOST, ...PAIR, ...(production ? { POLYPHONY_PRODUCTION_HOST: PROD } : {}), ...(signInMail ? { POLYPHONY_LIVE_SIGN_IN_MAIL: "1" } : {}) };
  const ctx = buildContext({ env: "staging", vars, fetch: world.fetch, components: COMPONENTS, addSecret: (v) => secrets.push(v) });
  if (signInMail) await attackChain(ctx, { deadlineMs: 50, pollMs: 10 });
  const results = await runScenarios(select(scenarios, parseSelector("component:attack"), "staging"), ctx);
  return { byId: Object.fromEntries(results.map((r) => [r.id, r])), results, secrets };
}

const ALL = ["attack.link-other-browser", "attack.consent-page", "attack.mix-up-iss", "attack.code-misuse", "attack.audience", "attack.refresh-reuse"];

test("given an honest staging on a run that may send mail, every attack scenario passes and none says WARNING", async () => {
  const { results } = await attack(fakeStaging());
  assert.deepEqual(results.map((r) => r.id), ALL);
  for (const r of results) {
    assert.equal(r.ok, true, `${r.id}: ${r.detail}`);
    assert.doesNotMatch(r.detail, /WARNING|none deployed/);
  }
});

// [the way staging gives in, the scenario that must fail]
const CASES = [
  ["link-any-browser", "attack.link-other-browser"],
  ["consent-frameable", "attack.consent-page"],
  ["consent-cacheable", "attack.consent-page"],
  ["consent-cross-origin", "attack.consent-page"],
  ["consent-name-unsaid", "attack.consent-page"],
  ["no-iss", "attack.mix-up-iss"],
  ["code-any-redirect", "attack.code-misuse"],
  ["code-replayable", "attack.code-misuse"],
  ["code-replayable-by-other-client", "attack.code-misuse"],
  ["any-resource", "attack.audience"],
  ["bearer-session", "attack.audience"],
  ["production-takes-staging", "attack.audience"],
  ["production-redirects", "attack.audience"],
  ["production-silent", "attack.audience"],
  ["production-no-worker", "attack.audience"],
  ["production-unavailable", "attack.audience"],
  ["production-never-read-it", "attack.audience"],
  ["reuse-undetected", "attack.refresh-reuse"],
  ["retired-accepted", "attack.refresh-reuse"],
  ["cadence-honours-after-reuse", "attack.refresh-reuse"],
  ["spent-grace-issues", "attack.refresh-reuse"],
];
for (const [bad, id] of CASES) {
  test(`security: given a staging where ${bad}, ${id} fails`, async () => {
    const { byId } = await attack(fakeStaging({ bad }));
    assert.equal(byId[id].ok, false, `${id} passed against ${bad}: ${byId[id].detail}`);
  });
}

test("security: given a run that may send mail but wasn't given production's host, attack.audience fails naming the variable and nothing else in the chain does (FU-640)", async () => {
  const world = fakeStaging();
  const { byId, results } = await attack(world, { production: false });
  assert.equal(byId["attack.audience"].ok, false, byId["attack.audience"].detail);
  assert.match(byId["attack.audience"].detail, /^needs production-host: .*POLYPHONY_PRODUCTION_HOST/);
  for (const r of results) if (r.id !== "attack.audience") assert.equal(r.ok, true, `${r.id}: ${r.detail}`);
  assert.ok(world.seen.every((s) => new URL(s.url).hostname === HOST), "only staging was asked");
});

test("security: given an honest production, attack.audience says production refused the token as invalid; given one that takes it, it says so; given a redirect, it never says accepted", async () => {
  assert.match((await attack(fakeStaging())).byId["attack.audience"].detail, /the staging token at production: 401 invalid_token/);
  assert.match((await attack(fakeStaging({ bad: "production-takes-staging" }))).byId["attack.audience"].detail, /production ACCEPTED the staging token: 200/);
  const redirected = (await attack(fakeStaging({ bad: "production-redirects" }))).byId["attack.audience"].detail;
  assert.match(redirected, /the staging token at production: 302, not Cadence's 401 invalid_token/);
  assert.doesNotMatch(redirected, /ACCEPTED/);
});

test("security: no detail repeats a link, cookie, code, token or a page's text, and every token the chain learns is registered as a secret first", async () => {
  for (const bad of [null, "reuse-undetected", "code-replayable"]) {
    const { results, secrets } = await attack(fakeStaging({ bad }));
    for (const r of results) assert.doesNotMatch(r.detail, new RegExp(MARK), `${r.id} repeats a secret`);
    assert.ok(secrets.some((s) => s.startsWith("at")) && secrets.some((s) => s.startsWith("rt")) && secrets.some((s) => s.startsWith("code")), "tokens and the code are registered");
  }
});

test("given a deploy's run (no Sign-in mail), every attack scenario is none deployed and nothing is sent, with production's host or without it", async () => {
  const world = fakeStaging();
  const { results } = await attack(world, { signInMail: false, production: false });
  for (const r of results) assert.equal(r.detail, "none deployed", r.id);
  assert.equal(world.seen.length, 0);
});

test("given no Sign-in mail arrives (the hourly budget is spent), every attack scenario passes with a WARNING that says it didn't run, but the audience check fails saying production wasn't asked (FU-640)", async () => {
  const world = fakeStaging({ mail: false });
  const { results, byId } = await attack(world);
  assert.equal(byId["attack.audience"].ok, false, byId["attack.audience"].detail);
  assert.match(byId["attack.audience"].detail, /^production wasn't asked to refuse a staging token: no Sign-in mail arrived/);
  assert.ok(world.seen.every((s) => new URL(s.url).hostname === HOST), "production was asked");
  for (const r of results.filter((x) => x.id !== "attack.audience")) {
    assert.equal(r.ok, true, r.id);
    assert.match(r.detail, /^WARNING: not run: no Sign-in mail arrived/);
  }
});

test("security: the chain registers its clients only with reserved-domain redirects, and its two redirects differ", async () => {
  const world = fakeStaging();
  await attack(world);
  assert.notEqual(REDIRECT_URI, OTHER_REDIRECT_URI);
  for (const u of [REDIRECT_URI, OTHER_REDIRECT_URI]) assert.match(new URL(u).hostname, /\.example\.com$/);
  const regs = world.seen.filter((s) => new URL(s.url).pathname === "/oauth/register");
  assert.equal(regs.length, 2, "two clients a run");
});

test("security: CI's Access pair goes only to staging; the production probe carries no pair", async () => {
  const world = fakeStaging();
  await attack(world);
  for (const s of world.seen) if (new URL(s.url).hostname !== HOST) assert.equal(s.headers["cf-access-client-id"], undefined, s.url);
  assert.ok(world.seen.some((s) => new URL(s.url).hostname === PROD), "production was probed");
});

test("every attack scenario is staging only and needs CI's Access pair; the audience check needs production's host too", () => {
  for (const s of scenarios) {
    assert.deepEqual(s.environments, ["staging"], s.id);
    assert.deepEqual(s.needs, s.id === "attack.audience" ? ["access", "production-host"] : ["access"], s.id);
  }
});
