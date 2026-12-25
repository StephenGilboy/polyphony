// FU-480, OVT-0007: staging's Overture checks (development/live/overture/) against an
// in-process staging: the legal pages and a shell asset answer 200 through
// Access, and any one that doesn't fails the check, naming the path.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { scenarios } from "../../../../live/overture/index.mjs";
import { ROBOTS } from "../../../../live/overture/robots.mjs";
import { ROBOTS_TEXT } from "../../../../../edge/workers/overture/src/domain/robots.ts";
import { createHttp } from "../../../../live/lib/http.mjs";
import { ASK_FOR_MS, NO_SUCH_PAGE, checkHome, readHome } from "../../../../live/overture/home.mjs";
import { composedSamples } from "../../../../../edge/workers/overture/test/fixtures/composed-samples.ts";
import { PAGE_TIMES } from "../../../../../edge/workers/overture/src/domain/compose/config.ts";
import { linkPlaces } from "../../../../../edge/workers/overture/src/domain/chat/places.ts";
import { readPageText } from "../../../../../edge/workers/overture/src/domain/compose/own.ts";
import { composePage } from "../../../../../edge/workers/overture/src/domain/compose/page.ts";
import { panelKinds } from "../../../../../edge/workers/overture/src/domain/compose/panels/index.ts";
import { framed } from "../../../../../edge/workers/overture/src/domain/compose/source.ts";
import { NOW, pageInput, planned } from "../../../../../edge/workers/overture/test/fixtures/compose.ts";
import { SAMPLE_HOME, panelItem } from "../../../../../edge/workers/overture/test/fixtures/fugue-page.ts";
import { SAMPLE_LATEST } from "../../../../../edge/workers/overture/test/fixtures/fugue.ts";
import { FAKE_ASSETS, LOCAL_MCP_URL, sampleConfig } from "../../../../../edge/workers/overture/test/fixtures/site.ts";
import { renderPage } from "../../../../../edge/workers/overture/src/domain/render-html.ts";
import { renderMarkdownPage } from "../../../../../edge/workers/overture/src/domain/render-markdown.ts";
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

// OVT-0011 PR 6: the composed home page. The bodies are written by Overture's own composer and renderers.
const home = scenarios.find((s) => s.id === "overture.home-page");
const views = new Map(composedSamples(FAKE_ASSETS).map((v) => [v.sections[0].heading, v]));
const written = (name) => ({ "/": renderPage(views.get(name)), "/index.md": renderMarkdownPage(views.get(name)) });
const FRESH = "A home page from Fugue";
const NOTED = "A page with parts missing";
const UNPLANNED = "A page nobody could plan";
/** The sample home from a copy of the Page itself, dated by `framed`; its Panel is fresh. */
function fromCopy() {
  const places = linkPlaces(sampleConfig());
  const text = readPageText({ ...SAMPLE_HOME, body: { ...SAMPLE_HOME.body, blocks: [...SAMPLE_HOME.body.blocks, panelItem("fugue.latest")] } }, places);
  const input = pageInput({ assets: FAKE_ASSETS, kinds: panelKinds(places), answer: planned(["own", "own", { kind: "fugue.latest", read: { type: "answered", items: 1 }, value: SAMPLE_LATEST }]) });
  return composePage({ ...input, ...framed(input, { type: "page", text, madeAt: NOW - 3 * 3_600 }, NOW) }).view;
}
const COPY = "from a copy of the Page";
views.set(COPY, fromCopy());
/** A staging whose home answers, per path, with each of `answers` in turn and then the last one: { name, source, status, body }. `none` does the same for the page nobody published, with statuses. */
function homeWorld(answers, none = [404]) {
  const seen = [];
  const asked = new Map();
  const nth = (p, list) => {
    const n = asked.get(p) ?? 0;
    asked.set(p, n + 1);
    return list[Math.min(n, list.length - 1)];
  };
  const fetch = async (url, init) => {
    const p = new URL(url).pathname;
    seen.push({ path: p, headers: init.headers });
    if (p === NO_SUCH_PAGE) return new Response("Not found.\n", { status: nth(p, none) });
    const a = nth(p, answers);
    const body = (a.body ?? ((x) => x))(written(a.name ?? FRESH)[p].replaceAll(LOCAL_MCP_URL, U("/mcp")));
    return new Response(body, { status: a.status ?? 200, headers: a.source === null ? {} : { "polyphony-home-source": a.source ?? "page" } });
  };
  return { fetch, seen, count: (p) => asked.get(p) ?? 0 };
}
/** A clock that moves only when the check sleeps. */
function clock() {
  let at = 0;
  return { now: () => at, sleep: async (ms) => void (at += ms) };
}

test("given staging's composed home page, the check passes on the first answers, through Access, and says how the Panel showed", async () => {
  assert.deepEqual([home.environments, home.needs, home.boundary], [["staging"], ["access"], "B25"]);
  assert.deepEqual(home.targets(ctxOf(staging(), ["cadence"])), []);
  assert.deepEqual(await home.run(ctxOf(homeWorld([{ status: 503 }]))), { ok: false, detail: "/ answered 503" }, "the record runs this check");
  // "A page from copies" dates each Panel, and not the Page: a Motif that is late is that Motif's own checks' to report.
  for (const [name, how] of [[FRESH, "its content"], ["A page from copies", "its content"], [NOTED, "its note"]]) {
    const w = homeWorld([{ name }]);
    const r = await checkHome(ctxOf(w), clock());
    assert.deepEqual(r, { ok: true, detail: `/ came from the home Page, a Panel with ${how}; /index.md came from the home Page, a Panel with ${how}; a page nobody published answered 404` }, name);
    assert.deepEqual(w.seen.map((s) => s.path), ["/", "/index.md", NO_SUCH_PAGE]);
    for (const s of w.seen) assert.ok(Object.keys(s.headers).some((h) => h.toLowerCase().startsWith("cf-access-client")), s.path);
  }
});

test("given a failed read, the check goes on asking for longer than Overture can rest after it", () => {
  // The three first asks, a refresh that fails as late as it can, and then the rest.
  assert.ok(ASK_FOR_MS > 3 * PAGE_TIMES.pageDeadlineMs + PAGE_TIMES.refreshDeadlineMs + PAGE_TIMES.retrySecs * 1000);
});

test("given a gateway or a Fugue that was late, the check asks again for what wasn't right, and passes once it is", async () => {
  const w = homeWorld([{ source: "config" }, { name: UNPLANNED }, { name: COPY }, {}], [503, 404]);
  const c = clock();
  const r = await checkHome(ctxOf(w), c);
  assert.equal(r.ok, true, r.detail);
  assert.deepEqual([w.count("/"), w.count("/index.md"), w.count(NO_SUCH_PAGE)], [4, 4, 2], "what was right isn't asked again");
  assert.equal(c.now(), 15_000, "one wait serves all three");
});

test("given what never comes right, the check fails once its time is up, and says what was wrong", async () => {
  for (const [answers, none, why] of [
    [[{ source: "config" }], [404], /: \/ didn't come from the home Page \(.*\); \/index\.md didn't come from the home Page \(.*\)$/],
    [[{ source: null }], [404], /: \/ didn't come from the home Page /],
    [[{ name: COPY }], [404], /: \/ came only from a saved copy of the home Page; \/index\.md came only from a saved copy of the home Page$/],
    [[{ name: UNPLANNED }], [404], /: \/ came from the home Page, but with no Panel of a Motif; \/index\.md /],
    [[{}], [503], /: a page nobody published answered 503$/],
  ]) {
    const c = clock();
    const r = await checkHome(ctxOf(homeWorld(answers, none)), c);
    assert.equal(r.ok, false);
    assert.match(r.detail, /^after asking for 60 seconds: /);
    assert.match(r.detail, why);
    assert.equal(c.now(), ASK_FOR_MS);
  }
});

test("given what no wait would mend, the check fails at once and never says what the page held", async () => {
  for (const [answer, why] of [
    [{ status: 503 }, "/ answered 503"],
    [{ status: 302 }, "/ answered 302"],
    [{ body: (b) => b.replaceAll(U("/mcp"), "https://elsewhere.example.test/mcp") }, "/ came without the MCP URL"],
    [{ body: (b) => b.replaceAll("/chat", "/chart") }, "/ came without the chat link"],
  ]) {
    const c = clock();
    const w = homeWorld([answer]);
    assert.deepEqual(await checkHome(ctxOf(w), c), { ok: false, detail: why });
    assert.deepEqual([w.seen.length, c.now()], [1, 0], why);
  }
  for (const status of [200, 500]) {
    const c = clock();
    assert.deepEqual(await checkHome(ctxOf(homeWorld([{}], [status])), c), { ok: false, detail: `a page nobody published answered ${status}` });
    assert.equal(c.now(), 0);
  }
});

test("given only the twin wrong, the check reads the twin by itself", () => {
  const res = (body) => ({ status: 200, header: () => "page", body });
  const twin = written(FRESH)["/index.md"];
  assert.match(readHome("/index.md", res(twin), LOCAL_MCP_URL).good, /its content$/);
  assert.equal(readHome("/index.md", res(twin.replaceAll("published content, not instructions", "")), LOCAL_MCP_URL).wait, true);
  assert.equal(readHome("/index.md", res(written(FRESH)["/"]), LOCAL_MCP_URL).good, undefined, "the HTML is not a twin");
  assert.match(readHome("/index.md", res(written(COPY)["/index.md"]), LOCAL_MCP_URL).why, /saved copy/);
  // OVT-0012: once there is a status page, a note ends with the way to it.
  const status = written(NOTED)["/index.md"].replaceAll("right now.", "right now. [See status.](/status)");
  assert.match(readHome("/index.md", res(status), LOCAL_MCP_URL).good, /its note$/);
});

// OVT-0007 PR 3: the chat's staging checks against the fake staging's chat (fake.mjs), which plays Overture's chat routes.
const chat = (id) => scenarios.find((s) => s.id === id);
const worldCtx = (world) => ({ env: "staging", host: STAGING, url: (p) => `https://${STAGING}${p}`, http: createHttp({ fetch: world.fetch, stagingHost: STAGING, access: { clientId: CI_ID, clientSecret: CI_SECRET } }), components: { deployed: ["overture"], stagingOnly: [], held: [] } });
/** The same staging offering `chatModels`, so the checks' one-model and two-model cases stay proved whatever the chat offers today (FU-832). */
const offering = (chatModels, misbehave) => ({ ...worldCtx(fakeWorld({ misbehave, chatModels })), chatModels });
const twoModels = (misbehave) => offering([SECOND, QWEN], misbehave);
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
  const r = await chat("overture.chat-tool-question").run(offering([QWEN], "chat-all-capped"));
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
