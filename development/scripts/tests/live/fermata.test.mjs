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
import { honestFermata } from "./fermata-fake.mjs";
import { mailsSignIn } from "../../../live/lib/main.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const HOST = "staging.example.net";
const ORIGIN = `https://${HOST}`;
const ISSUER = `${ORIGIN}/oauth`;
const SECRET_MARK = "body-or-header-secret-text";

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
  const handler = honestFermata({ host: HOST, bad, mark: SECRET_MARK });
  return async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    assert.equal(url.protocol, "https:");
    assert.equal(url.host, HOST);
    assert.equal(init.redirect ?? req.redirect, "manual", "a redirect would be followed");
    if (req.headers.get("cf-access-client-id") !== PAIR.clientId || req.headers.get("cf-access-client-secret") !== PAIR.clientSecret) {
      return new Response("Access login page", { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login" } });
    }
    return handler(req);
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
    // Staging as it runs: Echo and Tonic are its deployed Motifs (D-379).
    components: { deployed: ["fermata", "mail-capture", "motif-echo", "motif-tonic"], stagingOnly: [], held: [] },
    signInMail: true,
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
  for (const id of ["fermata.metadata", "fermata.unserved-paths", "fermata.authorize-refused", "fermata.sign-in-form", "fermata.grants-page", "fermata.inbox-code-refused", "fermata.confirm-page", "fermata.token-refused"]) assert.ok(ids.has(id), id);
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
  ["dormant-scope", "fermata.metadata"],
  ["oidc-path", "fermata.unserved-paths"],
  ["case-token", "fermata.unserved-paths"],
  ["authorize-location", "fermata.authorize-refused"],
  ["code-issued", "fermata.sign-in-form"],
  ["no-form", "fermata.sign-in-form"],
  ["no-turnstile-csp", "fermata.sign-in-form"],
  ["grants-no-form", "fermata.grants-page"],
  ["grants-list", "fermata.grants-page"],
  ["grants-revoke-get", "fermata.grants-page"],
  ["inbox-setup", "fermata.inbox-code-refused"],
  ["inbox-redirect", "fermata.inbox-code-refused"],
  ["inbox-get", "fermata.inbox-code-refused"],
  ["confirm-closed", "fermata.confirm-page"],
  ["confirm-asks-code", "fermata.confirm-page"],
  ["confirm-forged", "fermata.confirm-page"],
  ["confirm-cross-site", "fermata.confirm-page"],
  ["replay-no-mail", "fermata.sign-in-replay"],
  ["consent-asks-visitor", "fermata.sign-in-replay"],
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

test("security: given metadata that is wrong in a way no earlier version explains, the failure is final; an old list of live Scopes or a missing document isn't (FU-1073)", async () => {
  for (const [bad, final] of [["issuer", true], ["http-url", true], ["plain", true], ["no-cimd", true], ["no-iss", true], ["private-scope", true], ["dormant-scope", undefined]]) {
    const r = await byId("fermata.metadata").run(ctx(bad));
    assert.deepEqual([r.ok, r.final], [false, final], `${bad}: ${r.detail}`);
  }
  const gone = await byId("fermata.metadata").run(ctxOver(async () => new Response("Not found.", { status: 404 })));
  assert.deepEqual([gone.ok, gone.final], [false, undefined]);
});

test("security: detail never carries a body or header value, whatever the answers", async () => {
  for (const bad of [null, "issuer", "http-url", "plain", "private-scope", "oidc-path", "case-token", "authorize-location", "code-issued", "no-form", "no-turnstile-csp", "grants-no-form", "grants-list", "grants-revoke-get", "inbox-setup", "inbox-redirect", "inbox-get", "confirm-closed", "confirm-asks-code", "confirm-forged", "confirm-cross-site", "replay-reusable", "replay-code-refused", "token-accepted", "dormant-scope"]) {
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

test("budget: the sign-in replay sends a Sign-in mail only on a run that may (the nightly, or an agent's run that asks), never on a deploy's", async () => {
  const c = ctx(null);
  c.signInMail = false;
  assert.deepEqual(await byId("fermata.sign-in-replay").targets(c), []);
  const nightly = "StephenGilboy/polyphony/.github/workflows/live-nightly.yml@refs/heads/main";
  assert.equal(mailsSignIn({ GITHUB_WORKFLOW_REF: nightly }), true);
  assert.equal(mailsSignIn({ POLYPHONY_LIVE_SIGN_IN_MAIL: "1" }), true);
  for (const vars of [{}, { GITHUB_WORKFLOW_REF: "StephenGilboy/polyphony/.github/workflows/deploy.yml@refs/heads/main" }, { GITHUB_WORKFLOW_REF: "x/.github/workflows/live-nightly.yml.bak@refs/heads/main" }, { GITHUB_WORKFLOW_REF: "live-nightly.yml@main" }, { POLYPHONY_LIVE_SIGN_IN_MAIL: "true" }]) {
    assert.equal(mailsSignIn(vars), false, JSON.stringify(vars));
  }
});
