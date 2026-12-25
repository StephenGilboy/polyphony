// FU-480, OVT-0007: staging's Overture checks (development/live/overture/) against an
// in-process staging: the legal pages and a shell asset answer 200 through
// Access, and any one that doesn't fails the check, naming the path.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { scenarios } from "../../../../live/overture/index.mjs";
import { ROBOTS } from "../../../../live/overture/robots.mjs";
import { ROBOTS_TEXT } from "../../../../../edge/workers/overture/src/domain/robots.ts";
import { createHttp } from "../../../../live/lib/http.mjs";
import { eventKinds } from "../../../../live/overture/chat.mjs";
import { CALLABLE_CODES } from "../../../../../edge/workers/overture/src/domain/chat/models.ts";
import { CI_ID, CI_SECRET, QWEN, SECOND, STAGING, fakeWorld } from "./fake.mjs";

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

// FU-909: robots.txt, byte for byte.
const robots = scenarios.find((s) => s.id === "overture.robots");

test("given the live checks' copy of robots.txt, it is the text Overture serves", () => {
  assert.equal(ROBOTS, ROBOTS_TEXT);
});

test("given staging, the robots check asks through Access and passes only on Overture's exact text", async () => {
  assert.deepEqual([robots.environments, robots.needs], [["staging"], ["access"]]);
  assert.deepEqual(robots.targets(ctxOf(staging(), ["cadence"])), []);
  const serve = (status, body, type = "text/plain; charset=utf-8") => {
    const seen = [];
    return { seen, fetch: async (url, init) => { seen.push({ path: new URL(url).pathname, headers: init.headers }); return new Response(body, { status, headers: { "content-type": type } }); } };
  };
  const good = serve(200, ROBOTS);
  const r = await robots.run(ctxOf(good));
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual(good.seen.map((s) => s.path), ["/robots.txt"]);
  assert.ok(Object.keys(good.seen[0].headers).some((h) => h.toLowerCase().startsWith("cf-access-client")));
  for (const [status, body, type] of [[522, ROBOTS], [200, `# managed\n${ROBOTS}`], [200, `${ROBOTS}\n`], [200, ""], [200, ROBOTS, "text/html"]]) {
    const bad = await robots.run(ctxOf(serve(status, body, type)));
    assert.equal(bad.ok, false, `${status} ${type}`);
    assert.doesNotMatch(bad.detail, /User-agent|managed\n/, "a body is never reported");
  }
});

// OVT-0007 PR 3: the chat's staging checks against the fake staging's chat (fake.mjs), which plays Overture's chat routes.
const chat = (id) => scenarios.find((s) => s.id === id);
const worldCtx = (world) => ({ env: "staging", host: STAGING, url: (p) => `https://${STAGING}${p}`, http: createHttp({ fetch: world.fetch, stagingHost: STAGING, access: { clientId: CI_ID, clientSecret: CI_SECRET } }), components: { deployed: ["overture"], stagingOnly: [], held: [] } });
/** The same staging with a second callable model listed first, so the checks' two-model cases stay proved while the chat offers one (FU-832). */
const twoModels = (misbehave) => ({ ...worldCtx(fakeWorld({ misbehave, chatModels: [SECOND, QWEN] })), chatModels: [SECOND, QWEN] });
const CHAT_IDS = ["overture.chat-page", "overture.chat-session", "overture.chat-tool-question", "overture.chat-refusals"];

test("given staging with the chat wired, every chat check passes on one shared session, through Access", async () => {
  const w = fakeWorld();
  const ctx = worldCtx(w);
  for (const id of CHAT_IDS) {
    const s = chat(id);
    assert.deepEqual([s.environments, s.needs], [["staging"], ["access"]], id);
    const r = await s.run(ctx);
    assert.equal(r.ok, true, `${id}: ${r.detail}`);
    assert.doesNotMatch(r.detail, /WARNING/, id);
  }
  const sessions = w.seen.filter((x) => new URL(x.url).pathname === "/chat/session");
  assert.equal(sessions.length, 2, "one session and one replay a run");
  assert.equal(w.seen.filter((x) => new URL(x.url).pathname === "/chat/turn" && /__Host-overture-chat=v1\.[A-Za-z0-9]{22}\.4102444800\.S{43}/.test(x.headers?.cookie ?? "")).length, CALLABLE_CODES.length + 2, "one turn per model plus the not-callable and system-history refusals carry the session (the tampered one differs)");
});

test("given a run within five minutes of another (the test token already redeemed), the session checks pass with a WARNING, and the turns that need it don't run", async () => {
  const w = fakeWorld();
  await w.fetch(`https://${STAGING}/chat/session`, { method: "POST", headers: { origin: `https://${STAGING}`, "content-type": "application/json", "cf-access-client-id": CI_ID, "cf-access-client-secret": CI_SECRET }, body: JSON.stringify({ turnstile: "XXXX.DUMMY.TOKEN.XXXX" }) });
  const ctx = worldCtx(w);
  for (const id of ["overture.chat-session", "overture.chat-tool-question", "overture.chat-refusals"]) {
    const r = await chat(id).run(ctx);
    assert.equal(r.ok, true, `${id}: ${r.detail}`);
    assert.match(r.detail, /WARNING/, id);
  }
  assert.equal(w.seen.filter((x) => new URL(x.url).pathname === "/chat/turn" && (x.headers?.cookie ?? "") !== "").length, 1, "only the forged cookie, no session turn");
});

test("given staging misbehaving one way, the chat check that covers it fails saying so", async () => {
  const cases = [
    ["chat-token-replays", "overture.chat-session", /replayed token answered 200/],
    ["chat-replay-sets-session", "overture.chat-session", /replayed token answered 403 \(human\) with a session cookie/],
    ["chat-no-tool", "overture.chat-tool-question", /no model called a Tool/],
    ["chat-model-error", "overture.chat-tool-question", /qwen-27b: no text, no done at the end, an error event \(failed\)/],
    ["chat-any-cookie", "overture.chat-refusals", /forged cookie: 400|forged cookie: 200/],
    ["overture-unconfigured", "overture.chat-page", /answered 503/],
  ];
  for (const [misbehave, id, why] of cases) {
    const r = await chat(id).run(worldCtx(fakeWorld({ misbehave })));
    assert.equal(r.ok, false, `${misbehave}: ${r.detail}`);
    assert.match(r.detail, why, misbehave);
  }
});

// FU-846: staging's small daily caps get used up on a busy day; a capped model is a WARNING, not a failure.
test("given a model whose daily cap is used up (429 cap or a cap event mid-answer), the Tool question passes with a WARNING naming it", async () => {
  for (const [misbehave, why] of [
    ["chat-capped", /second: 1 tool, 1 text, done; WARNING: today's staging cap is used up for qwen-27b \(429 cap\), so that model didn't answer$/],
    ["chat-capped-mid-answer", /second: 1 tool, 1 text, done; WARNING: today's staging cap is used up for qwen-27b \(cap mid-answer, 1 tool\), so that model didn't answer$/],
  ]) {
    const r = await chat("overture.chat-tool-question").run(twoModels(misbehave));
    assert.equal(r.ok, true, `${misbehave}: ${r.detail}`);
    assert.match(r.detail, why, misbehave);
  }
});

test("given every model capped, or the only uncapped one answering without a Tool, the Tool question passes with a WARNING that no Tool call was proved", async () => {
  const all = await chat("overture.chat-tool-question").run(twoModels("chat-all-capped"));
  assert.equal(all.ok, true, all.detail);
  assert.equal(all.detail, "WARNING: today's staging cap is used up for second (429 cap), qwen-27b (429 cap), so those models didn't answer; WARNING: no Tool call was proved this run");
  const skips = await chat("overture.chat-tool-question").run(twoModels("chat-one-capped-other-skips"));
  assert.equal(skips.ok, true, skips.detail);
  assert.match(skips.detail, /^qwen-27b: 0 tool, 1 text, done; WARNING: .*second \(429 cap\).*; WARNING: no Tool call was proved this run$/);
});

test("given the chat's only model capped, the Tool question passes with a WARNING, so a used-up cap never holds a deploy", async () => {
  const r = await chat("overture.chat-tool-question").run(worldCtx(fakeWorld({ misbehave: "chat-all-capped" })));
  assert.equal(r.ok, true, r.detail);
  assert.equal(r.detail, "WARNING: today's staging cap is used up for qwen-27b (429 cap), so that model didn't answer; WARNING: no Tool call was proved this run");
});

test("given a model capped and another failing, or a 429 that isn't the cap, the Tool question still fails, naming what wasn't the cap", async () => {
  const other = await chat("overture.chat-tool-question").run(twoModels("chat-capped-other-fails"));
  assert.equal(other.ok, false, other.detail);
  assert.match(other.detail, /^second: status 500 \(failed\); WARNING: today's staging cap is used up for qwen-27b \(429 cap\)/);
  const limited = await chat("overture.chat-tool-question").run(twoModels("chat-limited"));
  assert.equal(limited.ok, false, limited.detail);
  assert.match(limited.detail, /^qwen-27b: status 429 \(limited\)$/);
});

test("given one model answering without a Tool while another calls one, the Tool question still passes and shows which", async () => {
  const r = await chat("overture.chat-tool-question").run(twoModels("chat-one-skips-tool"));
  assert.equal(r.ok, true, r.detail);
  assert.match(r.detail, /second: 0 tool, 1 text, done/);
});

test("given Overture not deployed, the chat checks target nothing", () => {
  for (const id of CHAT_IDS) assert.deepEqual(chat(id).targets(ctxOf(staging(), ["cadence"])), [], id);
});

test("given the SSE body, eventKinds reads its events in order", () => {
  assert.deepEqual(eventKinds("event: tool\ndata: {}\n\nevent: text\ndata: {}\n\nevent: done\ndata: {}\n\n"), ["tool", "text", "done"]);
});
