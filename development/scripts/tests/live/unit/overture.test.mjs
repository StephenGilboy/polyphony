// FU-480: staging's Overture check (development/live/overture/) against an
// in-process staging: the legal pages and a shell asset answer 200 through
// Access, and any one that doesn't fails the check, naming the path.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { scenarios } from "../../../../live/overture/index.mjs";
import { createHttp } from "../../../../live/lib/http.mjs";

const HOST = "staging.example.test";
const U = (p) => `https://${HOST}${p}`;

function staging(broken = null) {
  const seen = [];
  const fetch = async (url, init) => {
    const p = new URL(url).pathname;
    seen.push({ path: p, headers: init.headers });
    if (p === broken) return new Response("This site is not configured yet.\n", { status: 503 });
    return new Response("ok", { status: 200 });
  };
  return { fetch, seen };
}
const ctxOf = (w, deployed = ["overture"]) => ({ env: "staging", host: HOST, url: U, http: createHttp({ fetch: w.fetch, stagingHost: HOST, access: { clientId: "id", clientSecret: "secret" } }), components: { deployed, stagingOnly: [], held: [] } });
const legal = scenarios.find((s) => s.id === "overture.legal-pages");

test("given staging with Overture configured, the check passes, asking each page and an asset through Access", async () => {
  assert.deepEqual(legal.environments, ["staging"]);
  assert.deepEqual(legal.needs, ["access"]);
  const w = staging();
  const r = await legal.run(ctxOf(w));
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual(w.seen.map((s) => s.path).slice(0, 4), ["/privacy", "/privacy.md", "/terms", "/terms.md"]);
  assert.match(w.seen[4].path, /^\/connect\/assets\/./);
  for (const s of w.seen) assert.ok(Object.keys(s.headers ?? {}).some((h) => h.toLowerCase().startsWith("cf-access-client")), s.path);
});

test("given one page or the asset not served, the check fails naming it", async () => {
  for (const path of ["/privacy", "/terms.md"]) {
    const r = await legal.run(ctxOf(staging(path)));
    assert.equal(r.ok, false, path);
    assert.match(r.detail, new RegExp(`${path.replace(".", "\\.")} answered 503`));
  }
});

test("given Overture not deployed, the check targets nothing", () => {
  assert.deepEqual(legal.targets(ctxOf(staging(), ["cadence"])), []);
  assert.deepEqual(legal.targets(ctxOf(staging())), ["overture"]);
});

// OVT-0006: /chat on staging, where the chat isn't wired until OVT-0007.
const chatPage = scenarios.find((s) => s.id === "overture.chat-page");
const UNAVAILABLE = "<p>The chat isn&#39;t available right now.</p>";
const CHAT_CSP = "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com";

function chatStaging(body, csp = CHAT_CSP, status = 200) {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push({ path: new URL(url).pathname, headers: init.headers });
    return new Response(body, { status, headers: { "content-security-policy": csp } });
  };
  return { fetch, seen };
}

test("given staging's /chat saying the chat isn't available, with the chat CSP and no question box, the check passes, asking through Access", async () => {
  assert.deepEqual(chatPage.environments, ["staging"]);
  assert.deepEqual(chatPage.needs, ["access"]);
  const w = chatStaging(`<main>${UNAVAILABLE}</main>`);
  const r = await chatPage.run(ctxOf(w));
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual(w.seen.map((s) => s.path), ["/chat"]);
  assert.ok(Object.keys(w.seen[0].headers ?? {}).some((h) => h.toLowerCase().startsWith("cf-access-client")));
});

test("given /chat not served, showing a question box, missing the sentence, or without Turnstile in its CSP, the check fails saying which", async () => {
  const cases = [
    [chatStaging("Not found.\n", CHAT_CSP, 404), /answered 404/],
    [chatStaging(`<main>${UNAVAILABLE}<textarea></textarea></main>`), /question box/],
    [chatStaging("<main><p>Hello</p></main>"), /isn't available/],
    [chatStaging(`<main>${UNAVAILABLE}</main>`, "default-src 'none'; script-src 'self'"), /CSP/],
  ];
  for (const [w, why] of cases) {
    const r = await chatPage.run(ctxOf(w));
    assert.equal(r.ok, false);
    assert.match(r.detail, why);
  }
});

test("given Overture not deployed, the chat page check targets nothing", () => {
  assert.deepEqual(chatPage.targets(ctxOf(staging(), ["cadence"])), []);
});
