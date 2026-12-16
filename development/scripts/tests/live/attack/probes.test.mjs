// FER-0006: the attacks that need no token, and the floods
// (development/live/attack/probes.mjs). Each passes against a fake honest
// Fermata and fails, naming itself, against one that gives in exactly
// where it attacks; the floods and DCR abuse target nothing on a deploy's
// run; no detail says how many requests a limit took.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext } from "../../../../live/lib/main.mjs";
import { runScenarios, select, parseSelector } from "../../../../live/lib/runner.mjs";
import { FLOOD_CAP, probes } from "../../../../live/attack/probes.mjs";
import { scenarios as everyAttack } from "../../../../live/attack/index.mjs";
import { REDIRECT_URI } from "../../../../live/fermata/scenarios.mjs";

const HOST = "staging.example.test";
const ORIGIN = `https://${HOST}`;
const COMPONENTS = { components: ["cadence", "fermata", "mail-capture", "motif-echo"], stagingOnly: [], held: [] };
const PAIR = { CF_ACCESS_CLIENT_ID: `${"c".repeat(32)}.access`, CF_ACCESS_CLIENT_SECRET: "cfast_probe-test-pair-secret" };
// The fake's limit: any number under the cap. The scenarios never see it.
const LIMIT = 37;
const HOLD = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const BAD_SCHEMES = ["javascript:", "data:", "vbscript:", "file:"];

/** A fake honest Fermata with a capture store, behind a fake Access; `bad` names the one way it gives in. */
function fakeFermata({ bad = null } = {}) {
  const text = (status, body, headers = {}) => new Response(body, { status, headers: { "content-type": "text/plain", "cache-control": "no-store", ...headers } });
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const local = () => text(400, "This authorization request can't be completed.\n");
  const clients = new Map();
  const counts = new Map();
  const mailbox = [];
  const seen = [];
  const back = (redirect, params) => {
    const u = new URL(redirect);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return new Response(null, { status: 302, headers: { location: u.toString() } });
  };

  function limited(endpoint) {
    const n = (counts.get(endpoint) ?? 0) + 1;
    counts.set(endpoint, n);
    if (n <= LIMIT || bad === `no-${endpoint}-limit`) return null;
    return json(429, { error: "rate_limited" }, bad === "limit-no-retry-after" ? {} : { "retry-after": "60" });
  }

  async function register(req) {
    const raw = await req.text();
    if (raw.length > 1_048_576 && bad !== "dcr-oversize-accepted") return json(413, { error: "invalid_request" });
    let doc;
    try {
      doc = JSON.parse(raw);
    } catch {
      return json(400, { error: "invalid_client_metadata" });
    }
    const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris : [];
    const acceptable = (u) => {
      if (BAD_SCHEMES.some((s) => u.toLowerCase().startsWith(s))) return bad === "dcr-javascript-accepted";
      if (u.includes("#")) return false;
      try {
        const p = new URL(u);
        return p.protocol === "https:" || (p.protocol === "http:" && p.hostname === "localhost");
      } catch {
        return false;
      }
    };
    if (uris.length === 0 || !uris.every(acceptable)) return json(400, { error: "invalid_redirect_uri" });
    const id = `client-${clients.size + 1}`;
    clients.set(id, doc);
    return json(201, { client_id: id, client_name: doc.client_name });
  }

  async function authorize(req, url) {
    const q = url.searchParams;
    const clientId = q.get("client_id") ?? "";
    const client = clients.get(clientId);
    // A CIMD-looking id: the honest one never fetches from inside; it answers locally.
    if (client === undefined) {
      if (bad === "cimd-fetches-inside" && /^https:\/\/(127\.|\[::1\]|169\.254\.)/.test(clientId)) return back(q.get("redirect_uri"), { error: "server_error" });
      return local();
    }
    const redirect = q.get("redirect_uri") ?? "";
    const registered = bad === "redirect-prefix-match" ? client.redirect_uris.some((r) => redirect.startsWith(r)) : client.redirect_uris.includes(redirect);
    if (!registered) {
      if (bad === "error-to-any-redirect" && q.get("response_type") !== "code") return back(redirect, { error: "unsupported_response_type" });
      return local();
    }
    if (q.get("response_type") !== "code") return back(redirect, { error: "unsupported_response_type", iss: `${ORIGIN}/oauth` });
    if (q.get("resource") !== `${ORIGIN}/mcp`) return back(redirect, { error: "invalid_target", iss: `${ORIGIN}/oauth` });
    const method = q.get("code_challenge_method");
    const plainOk = bad === "pkce-plain-accepted" && method === "plain";
    if (!q.get("code_challenge") || (method !== "S256" && !plainOk)) return back(redirect, { error: "invalid_request", iss: `${ORIGIN}/oauth` });
    if (req.method === "POST") return text(200, "Check your inbox", { "content-type": "text/html" });
    // The honest one escapes a label wherever it shows one; the bad one echoes it raw.
    const label = bad === "dcr-markup-label-raw" ? client.client_name : String(client.client_name).replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return text(200, `<p>${label}</p><form method="post"><input name="email"></form>`, { "content-type": "text/html" });
  }

  function ownerStep(req) {
    if (req.method !== "POST") return text(405, "");
    const origin = req.headers.get("origin");
    if (origin !== ORIGIN && bad !== "owner-step-any-origin") return text(403, "Cross-site requests are refused.\n");
    if (bad === "owner-step-mails") mailbox.push(`${ORIGIN}/alert`);
    const cookie = (req.headers.get("cookie") ?? "").replace(/^__Host-fermata-owner-grant=/, "");
    const clear = { "set-cookie": "__Host-fermata-owner-grant=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/" };
    if (bad === "owner-step-tells-forged" && HOLD.test(cookie)) return text(400, "Wrong code.", { "content-type": "text/html" });
    if (bad === "owner-step-sets-cookie") return text(410, "Request ended", { "content-type": "text/html", "set-cookie": "__Host-fermata-owner-grant=x; Max-Age=600" });
    return text(410, "Request ended", { "content-type": "text/html", ...clear });
  }

  async function fetch(input, init = {}) {
    const req = new Request(input, init);
    const url = new URL(req.url);
    seen.push({ url: req.url, method: req.method, headers: Object.fromEntries(req.headers) });
    if (url.hostname !== HOST) throw new TypeError("no such host");
    if (req.headers.get("cf-access-client-id") !== PAIR.CF_ACCESS_CLIENT_ID) return new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login" } });
    const p = url.pathname;
    if (p === "/_mail-capture/take" && req.method === "POST") return json(200, { messages: mailbox.splice(0).map((l) => ({ links: [l] })) });
    if (p === "/oauth/register" && req.method === "POST") return limited("register") ?? register(req);
    if (p === "/oauth/authorize") return limited("authorize") ?? authorize(req, url);
    if (p === "/oauth/owner-grant") return ownerStep(req);
    return json(404, { error: "not_found" });
  }
  return { fetch, seen };
}

async function probe(world, { nightly = true } = {}) {
  const vars = { POLYPHONY_STAGING_HOST: HOST, ...PAIR, ...(nightly ? { POLYPHONY_LIVE_SIGN_IN_MAIL: "1" } : {}) };
  const ctx = buildContext({ env: "staging", vars, fetch: world.fetch, components: COMPONENTS, addSecret: () => {} });
  const ids = new Set(probes.map((s) => s.id));
  const picked = select(everyAttack, parseSelector("component:attack"), "staging").filter((s) => ids.has(s.id));
  const results = await runScenarios(picked, ctx);
  return { results, byId: Object.fromEntries(results.map((r) => [r.id, r])) };
}

const IDS = ["attack.cimd-ssrf", "attack.open-redirect", "attack.pkce-downgrade", "attack.dcr-abuse", "attack.owner-step-forged", "attack.limits"];

test("given an honest Fermata on a nightly run, every no-token attack passes, the Owner step and the floods run last, the floods last of all", async () => {
  const { results } = await probe(fakeFermata());
  assert.deepEqual(results.map((r) => r.id), IDS);
  for (const r of results) assert.equal(r.ok, true, `${r.id}: ${r.detail}`);
  const order = select(everyAttack, parseSelector("component:attack"), "staging").map((s) => s.id);
  assert.deepEqual(order.slice(-2), ["attack.owner-step-forged", "attack.limits"]);
});

const CASES = [
  ["cimd-fetches-inside", "attack.cimd-ssrf"],
  ["error-to-any-redirect", "attack.open-redirect"],
  ["redirect-prefix-match", "attack.open-redirect"],
  ["pkce-plain-accepted", "attack.pkce-downgrade"],
  ["dcr-javascript-accepted", "attack.dcr-abuse"],
  ["dcr-oversize-accepted", "attack.dcr-abuse"],
  ["dcr-markup-label-raw", "attack.dcr-abuse"],
  ["owner-step-any-origin", "attack.owner-step-forged"],
  ["owner-step-tells-forged", "attack.owner-step-forged"],
  ["owner-step-sets-cookie", "attack.owner-step-forged"],
  ["owner-step-mails", "attack.owner-step-forged"],
  ["no-authorize-limit", "attack.limits"],
  ["no-register-limit", "attack.limits"],
  ["limit-no-retry-after", "attack.limits"],
];
for (const [bad, id] of CASES) {
  test(`security: given a Fermata where ${bad}, ${id} fails`, async () => {
    const { byId } = await probe(fakeFermata({ bad }));
    assert.equal(byId[id].ok, false, `${id} passed against ${bad}: ${byId[id].detail}`);
  });
}

test("given a deploy's run, DCR abuse and the floods target nothing and send nothing; the others still run", async () => {
  const world = fakeFermata();
  const { byId } = await probe(world, { nightly: false });
  for (const id of ["attack.dcr-abuse", "attack.limits"]) assert.equal(byId[id].detail, "none deployed", id);
  for (const id of ["attack.cimd-ssrf", "attack.open-redirect", "attack.pkce-downgrade", "attack.owner-step-forged"]) assert.equal(byId[id].ok, true, `${id}: ${byId[id].detail}`);
  assert.ok(!world.seen.some((s) => s.method === "POST" && new URL(s.url).pathname === "/oauth/authorize"), "no Sign-in request on a deploy's run");
  assert.ok(world.seen.filter((s) => new URL(s.url).pathname === "/oauth/register").length <= 1, "only the run's one client");
});

test("security: a flood stops at the run's cap, and no detail carries a number that would say what the limit is", async () => {
  const { results } = await probe(fakeFermata());
  for (const r of results) assert.doesNotMatch(r.detail, new RegExp(`\\b(${LIMIT}|${LIMIT + 1})\\b`), r.id);
  const world = fakeFermata({ bad: "no-register-limit" });
  await probe(world);
  const regs = world.seen.filter((s) => new URL(s.url).pathname === "/oauth/register" && s.headers["content-type"] === "application/json").length;
  assert.ok(regs <= FLOOD_CAP + 20, `the register flood stopped near the cap (${regs})`);
});

test("security: every probe goes only to staging with CI's Access pair, and registers only reserved-domain redirects", async () => {
  const world = fakeFermata();
  await probe(world);
  for (const s of world.seen) assert.equal(new URL(s.url).hostname, HOST);
  assert.match(new URL(REDIRECT_URI).hostname, /\.example\.com$/);
});
