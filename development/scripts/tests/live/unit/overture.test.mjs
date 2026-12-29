// FU-480, OVT-0007: staging's Overture checks (development/live/overture/) against an
// in-process staging: the legal pages and a shell asset answer 200 through
// Access, and any one that doesn't fails the check, naming the path.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { scenarios } from "../../../../live/overture/index.mjs";
import { ROBOTS } from "../../../../live/overture/robots.mjs";
import { ROBOTS_TEXT } from "../../../../../edge/workers/overture/src/domain/robots.ts";
import { createHttp } from "../../../../live/lib/http.mjs";
import { PAGES, readHead, readPicture } from "../../../../live/overture/head.mjs";
import { PICTURE_FILE, PICTURE_PATH, headFor, linkFor, pictureAnswer } from "./page-head.mjs";
import { checkDoors, doorsOn, ownLinks } from "../../../../live/overture/doors.mjs";
import { NO_SUCH_DRAFT, checkDraft } from "../../../../live/overture/draft.mjs";
import { draftAnswerOf } from "./draft-page.mjs";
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
import { SAMPLE_LATEST, SAMPLE_POST, latest } from "../../../../../edge/workers/overture/test/fixtures/fugue.ts";
import { POST_PATH, postView, postsView } from "../../../../../edge/workers/overture/test/fixtures/posts.ts";
import { FAKE_ASSETS, LOCAL_MCP_URL, sampleConfig } from "../../../../../edge/workers/overture/test/fixtures/site.ts";
import { renderHtml, renderPage } from "../../../../../edge/workers/overture/src/domain/render-html.ts";
import { renderMarkdownPage } from "../../../../../edge/workers/overture/src/domain/render-markdown.ts";
import { withPicture } from "../../../../../edge/workers/overture/src/domain/head.ts";
import { homePage } from "../../../../../edge/workers/overture/src/domain/home.ts";
import { scenarios as productionScenarios } from "../../../../live/production/index.mjs";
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
    assert.deepEqual(r, { ok: true, detail: `a page nobody published answered 404; / came from the home Page, a Panel with ${how}; /index.md came from the home Page, a Panel with ${how}` }, name);
    assert.deepEqual(w.seen.map((s) => s.path), [NO_SUCH_PAGE, "/", "/index.md"]);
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
    assert.deepEqual([w.seen.length, c.now()], [2, 0], why);
  }
  const c = clock();
  assert.deepEqual(await checkHome(ctxOf(homeWorld([{}], [500])), c), { ok: false, detail: "a page nobody published answered 500" });
  assert.equal(c.now(), 0);
});

test("security: given a page nobody published that is served or redirects, the failure is final, whatever else is wrong", async () => {
  for (const status of [200, 302]) {
    for (const answer of [{}, { status: 503 }]) {
      const c = clock();
      assert.deepEqual(await checkHome(ctxOf(homeWorld([answer], [status])), c), { ok: false, detail: `a page nobody published answered ${status}`, final: true });
      assert.equal(c.now(), 0);
    }
  }
  assert.equal((await checkHome(ctxOf(homeWorld([{}], [503, 200])), clock())).final, true, "served after a wait");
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

// OVT-0017: the doors. The pages are written by Overture's own composer and renderer, from the newcomers' sample.
const doors = scenarios.find((s) => s.id === "overture.home-doors");
const productionDoors = productionScenarios.find((s) => s.id === "production.home-doors");
const here = (html) => html.replaceAll(LOCAL_MCP_URL, U("/mcp")).replaceAll("https://example.com/", U("/"));
const NEWCOMERS = here(renderPage(views.get("Look around, or ask me something.")));
const CONFIG = here(renderHtml(homePage(sampleConfig(), FAKE_ASSETS)));
const PAUSED = here(renderPage(composePage(pageInput({ answer: { type: "paused" } })).view));
/** A site whose `/` and other paths answer with each of their list in turn and then the last one: { status, source, body }. */
function doorWorld(home, others = {}) {
  const seen = [];
  const asked = new Map();
  const fetch = async (url, init) => {
    const u = new URL(url);
    seen.push({ path: u.pathname + u.search, headers: init.headers });
    const list = u.pathname === "/" ? home : (others[u.pathname] ?? [{ status: 200 }]);
    const n = asked.get(u.pathname) ?? 0;
    asked.set(u.pathname, n + 1);
    const a = list[Math.min(n, list.length - 1)];
    return new Response(a.body ?? "<main>a page</main>", { status: a.status ?? 200, headers: a.source === undefined ? {} : { "polyphony-home-source": a.source } });
  };
  return { fetch, seen, count: (p) => asked.get(p) ?? 0 };
}
const PAGE = { source: "page", body: NEWCOMERS };
const FROM_CONFIG = { source: "config", body: CONFIG };
const STAGING_DOORS = { withAccess: true, pageRequired: true };
const PRODUCTION_DOORS = { withAccess: false, pageRequired: true };
const NOT_REQUIRED = { withAccess: false, pageRequired: false };

test("given a home Page with three doors, the check asks for each link to the site once, through Access on staging and with no credential on production", async () => {
  assert.deepEqual([doors.environments, doors.needs, doors.boundary, productionDoors.boundary], [["staging"], ["access"], "B25", "B25"]);
  assert.deepEqual(doors.targets(ctxOf(staging(), ["cadence"])), []);
  for (const [s, access] of [[doors, true], [productionDoors, false]]) {
    const w = doorWorld([PAGE]);
    const r = await s.run(ctxOf(w));
    assert.deepEqual(r, { ok: true, detail: `/ came from the home Page, with 3 doors; each of its ${ownLinks(NEWCOMERS, U("/")).length} links to this site leads somewhere` });
    const paths = w.seen.map((x) => x.path);
    for (const path of ["/", "/chat", "/pages/about", "/privacy", "/terms"]) assert.equal(paths.filter((p) => p === path).length, 1, path);
    for (const x of w.seen) assert.equal(Object.keys(x.headers).some((h) => /^(cf-access-client|authorization)/i.test(h)), access, x.path);
  }
});

test("given a page's HTML, the check finds the links that stay on the site, with their fragments, and counts the doors", () => {
  const links = ownLinks(NEWCOMERS, U("/"));
  assert.ok(links.some((l) => l.path === "/" && l.id === "connect"));
  assert.ok(links.some((l) => l.path === "/pages/about" && l.id === null));
  assert.ok(!links.some((l) => l.path === "/source") || NEWCOMERS.includes(U("/source")));
  assert.deepEqual(ownLinks('<a href="https://elsewhere.test/x">a</a><a href="mailto:a@b.test">b</a><a class="action" href="/a?b=1&amp;c=2#d">c</a><a href="/a?b=1&amp;c=2#d">c</a>', U("/")), [{ path: "/a?b=1&c=2", id: "d" }]);
  assert.deepEqual([doorsOn(NEWCOMERS), doorsOn(CONFIG)], [3, 0]);
});

// OVT-0016: the tags. The pages are written by Overture's own renderer.
const heads = scenarios.find((s) => s.id === "overture.page-heads");
const productionHeads = productionScenarios.find((s) => s.id === "production.page-heads");

test("given what Overture's renderer writes, the head check finds nothing wrong, and each fault by its name", () => {
  for (const view of [NEWCOMERS, CONFIG]) assert.deepEqual(readHead(view, U("/")), []);
  assert.ok(CONFIG.includes('<p class="lead">') && CONFIG.includes('<meta name="description"'));
  for (const [body, why] of [
    [CONFIG.replace(/<link rel="canonical"[^\n]*\n/, "$&$&"), ["2 canonical addresses"]],
    [CONFIG.replace(/<link rel="canonical"[^\n]*\n/, ""), ["0 canonical addresses"]],
    [CONFIG.replace(/<meta name="description"[^\n]*\n/, ""), ["0 descriptions, not 1"]],
    [CONFIG.replace(/<meta name="description"[^\n]*\n/, "$&$&"), ["2 descriptions, not 1"]],
    [CONFIG.replaceAll('<p class="lead">', "<p>"), ["1 descriptions, not 0"]],
    [CONFIG.replace(/(<meta property="og:title" content=")[^"]*/, "$1"), ["no single og:title"]],
    [CONFIG.replace(/(<meta property="og:url" content=")/, "$1x"), ["an og:url that isn't its own address"]],
    [CONFIG.replace(/<meta property="og:image" [^\n]*\n/, ""), ["no single og:image", "no picture on its own host"]],
    [CONFIG.replace(/(<meta property="og:image" content=")[^"]*/, "$1https://elsewhere.test/x.png"), ["no picture on its own host"]],
    [CONFIG.replace(/<meta property="og:image:alt"[^\n]*\n/, ""), ["no single og:image:alt"]],
  ]) assert.deepEqual(readHead(body, U("/")), why);
  // A Panel's lead is not the page's.
  assert.deepEqual(readHead(`${headFor(new URL(U("/")).host, "/")}<h1>A</h1><h2>B</h2><p class="lead">C</p>`, U("/")), []);
});

test("given a site whose pages have their tags, the check passes, through Access on staging and with no credential on production, and never says what a tag held", async () => {
  assert.deepEqual([heads.environments, heads.needs], [["staging"], ["access"]]);
  assert.deepEqual(heads.targets(ctxOf(staging(), ["cadence"])), []);
  for (const [s, access] of [[heads, true], [productionHeads, false]]) {
    const seen = [];
    const world = (status = 200) => ({ seen, fetch: async (url, init) => {
      const { host, pathname } = new URL(url);
      seen.push({ path: pathname, headers: init.headers });
      if (pathname === PICTURE_PATH) return pictureAnswer();
      if (pathname === "/posts") return new Response("Not found.\n", { status: 404 });
      return new Response(headFor(host, pathname), { status, headers: linkFor(host, pathname) });
    } });
    assert.deepEqual(await s.run(ctxOf(world())), { ok: true, detail: "4 pages name their own address, say what they are and show a picture; 3 twins name their page" });
    assert.deepEqual(seen.map((x) => x.path), ["/posts", ...PAGES, PICTURE_PATH, PICTURE_PATH, "/index.md", "/privacy.md", "/terms.md"]);
    for (const x of seen) assert.equal(Object.keys(x.headers).some((h) => /^cf-access-client/i.test(h)), access, x.path);
    assert.match((await s.run(ctxOf(world(503)))).detail, /^\/ came with status 503; .*\/terms\.md came with status 503$/);
  }
});

test("given the blog open, the check reads the list and its newest Post too, which must say that it is an article; while /posts is a 404 it asks for neither", async () => {
  const LIST = renderPage(postsView(SAMPLE_LATEST));
  const POST = renderPage(postView(SAMPLE_POST));
  const OWN = renderPage(withPicture(postView(SAMPLE_POST), { version: "1", alt: "A first post" }));
  assert.ok(LIST.includes(`href="${POST_PATH}"`));
  const own = (host, body) => body.replaceAll("https://example.com", `https://${host}`);
  const run = async (list, post) => {
    const asked = [];
    const r = await heads.run(ctxOf({ seen: [], fetch: async (url) => {
      const { host, pathname } = new URL(url);
      asked.push(pathname);
      if (pathname.endsWith(".png")) return pathname === PICTURE_PATH ? new Response("", { status: 404 }) : pictureAnswer();
      if (pathname === "/posts") return list(host);
      if (pathname.startsWith("/posts/")) return post(host);
      return new Response(headFor(host, pathname).replace(PICTURE_PATH, "/connect/assets/preview.png"), { status: 200, headers: linkFor(host, pathname) });
    } }));
    return { ...r, asked: asked.filter((p) => p.startsWith("/posts")) };
  };
  const page = (body) => (host) => new Response(own(host, body), { status: 200 });
  const none = () => new Response("Not found.\n", { status: 404 });
  const good = await run(page(LIST), page(POST));
  assert.deepEqual([good.ok, good.asked], [true, ["/posts", POST_PATH]], good.detail);
  assert.match(good.detail, /^6 pages /);
  const closed = await run(none, none);
  assert.deepEqual([closed.ok, closed.asked], [true, ["/posts"]], closed.detail);
  const empty = await run(page(renderPage(postsView(latest()))), none);
  assert.deepEqual([empty.ok, empty.asked], [true, ["/posts"]], empty.detail);
  assert.match(empty.detail, /^5 pages /);
  for (const [post, why] of [
    [none, "the newest post came with status 404"],
    [page(POST.replace('content="article"', 'content="website"')), "the newest post came with another type than article"],
    [page(POST.replace(/<meta property="article:modified_time"[^\n]*\n/, "")), "the newest post came with no single article:modified_time"],
    [page(POST.replace("BlogPosting", "WebSite")), "the newest post came with no structured data of its own"],
    [page(POST.replace('"@type"', "@type")), "the newest post came with no structured data of its own"],
    [page(POST.replace(/("url":"[^"]*)"\}<\/script>/, '$1x"}</script>')), "the newest post came with no structured data of its own"],
    [page(POST.replace('"@type":"BlogPosting"', '"@type":"BlogPosting","image":"https://example.com/connect/assets/site-preview.png"')), "the newest post came with structured data with another picture than the post's own"],
    [page(OWN.replace(/,"image":"[^"]*"/, "")), "the newest post came with structured data with another picture than the post's own"],
  ]) assert.deepEqual([(await run(page(LIST), post)).detail], [why]);
  const pictured = await run(page(LIST), page(OWN));
  assert.deepEqual([pictured.ok, pictured.asked], [true, ["/posts", POST_PATH, `${POST_PATH}.png`]], pictured.detail);
  assert.equal((await run(() => new Response("", { status: 503 }), none)).detail, "/posts came with status 503");
});

test("given a page's picture, the check wants a PNG of the size the page gives, and asks nothing of another host", async () => {
  const body = headFor("site.test", "/");
  const answer = (over = {}) => ({ status: 200, header: () => "image/png", bytes: new Uint8Array(PICTURE_FILE), ...over });
  const resized = (at) => { const file = Buffer.from(PICTURE_FILE); file.writeUInt32BE(600, at); return new Uint8Array(file); };
  assert.equal(readPicture(answer(), body), null);
  for (const [res, page, why] of [
    [answer({ status: 404 }), body, "status 404"],
    [answer({ header: () => "text/html" }), body, "another type than image/png"],
    [answer({ bytes: new TextEncoder().encode("<html>not a picture at all</html>") }), body, "a file that isn't a PNG"],
    [answer({ bytes: new Uint8Array() }), body, "a file that isn't a PNG"],
    [answer({ bytes: resized(16) }), body, "a size that isn't 1200 by 630"],
    [answer({ bytes: resized(20) }), body, "a size that isn't 1200 by 630"],
    [answer(), body.replace('"630"', '"600"'), "a size that isn't 1200 by 630"],
  ]) assert.equal(readPicture(res, page), why);
  const asked = [];
  const elsewhere = { seen: [], fetch: async (url) => { const { host, pathname } = new URL(url); asked.push(host); return new Response(headFor("elsewhere.test", pathname), { status: 200, headers: linkFor(host, pathname) }); } };
  assert.match((await heads.run(ctxOf(elsewhere))).detail, /no picture on its own host/);
  assert.deepEqual([...new Set(asked)], [new URL(U("/")).host]);
});

test("given the site's own picture, the check asks for it at its bare address: a PNG where the pages name it, and a 404 where they don't", async () => {
  const site = (named, own) => ({ seen: [], fetch: async (url) => {
    const { host, pathname, search } = new URL(url);
    if (pathname === PICTURE_PATH && search === "") return own();
    if (pathname.endsWith(".png")) return pictureAnswer();
    return new Response(headFor(host, pathname).replace(PICTURE_PATH, named), { status: 200, headers: linkFor(host, pathname) });
  } });
  const missing = () => new Response("Not found.\n", { status: 404 });
  const other = "/connect/assets/preview.png";
  for (const [named, own, why] of [
    [PICTURE_PATH, pictureAnswer, null],
    [PICTURE_PATH, missing, "the site's own picture came with status 404"],
    [other, missing, null],
    [other, pictureAnswer, "the site's own picture came with status 200, though no page names it"],
  ]) {
    const r = await heads.run(ctxOf(site(named, () => own())));
    assert.deepEqual([r.ok, r.ok ? null : r.detail], [why === null, why]);
  }
});

test("given a gateway that was asleep, the check asks for / until the home Page fills it", async () => {
  const c = clock();
  const w = doorWorld([FROM_CONFIG, FROM_CONFIG, PAGE]);
  const r = await checkDoors(ctxOf(w), STAGING_DOORS, c);
  assert.match(r.detail, /^\/ came from the home Page, with 3 doors; /);
  assert.deepEqual([r.ok, w.count("/"), c.now()], [true, 3, 10_000]);
});

test("given a home Page that never shows, the check fails on staging and on production", async () => {
  for (const [s, access] of [[doors, true], [productionDoors, false]]) {
    // / names no source at all, so the check fails without waiting.
    const w = doorWorld([{ body: CONFIG }]);
    assert.deepEqual(await s.run(ctxOf(w)), { ok: false, detail: "/ didn't come from the home Page (is one published here?)" }, s.id);
    assert.equal(w.count("/chat"), 0);
    assert.equal(Object.keys(w.seen[0].headers).some((h) => /^cf-access-client/i.test(h)), access, s.id);
  }
});

test("given a home Page that never shows, the check waits its time out, and where no Page is required it passes saying that no door was checked", async () => {
  const c = clock();
  assert.deepEqual(await checkDoors(ctxOf(doorWorld([FROM_CONFIG])), STAGING_DOORS, c), { ok: false, detail: "/ didn't come from the home Page (is one published here?)" });
  assert.equal(c.now(), ASK_FOR_MS);
  const w = doorWorld([FROM_CONFIG]);
  const r = await checkDoors(ctxOf(w), NOT_REQUIRED, clock());
  assert.equal(r.ok, true, r.detail);
  assert.match(r.detail, /^\/ didn't come from a home Page, so no door was checked; each of its \d links /);
  assert.equal(w.count("/chat"), 1, "the config's own links are checked all the same");
  assert.equal((await checkDoors(ctxOf(doorWorld([FROM_CONFIG], { "/chat": [{ status: 404 }] })), NOT_REQUIRED, clock())).ok, false);
  // Composed pages switched off: / names no source, and waiting wouldn't change that.
  const off = clock();
  assert.equal((await checkDoors(ctxOf(doorWorld([{ body: CONFIG }])), STAGING_DOORS, off)).ok, false);
  assert.equal(off.now(), 0);
});

test("given Lockdown on, the check passes at once and says that the site is paused", async () => {
  for (const how of [STAGING_DOORS, PRODUCTION_DOORS]) {
    const c = clock();
    const w = doorWorld([{ source: "config", body: PAUSED }]);
    assert.deepEqual(await checkDoors(ctxOf(w), how, c), { ok: true, detail: "the site is paused, so no door was checked" });
    assert.deepEqual([w.seen.length, c.now()], [1, 0]);
  }
  // A Page that says so in its own words is no pause.
  const w = doorWorld([{ source: "page", body: NEWCOMERS.replace('<div class="doors">', '<p>Paused by the owner. </p>\n<div class="doors">') }], { "/pages/about": [{ status: 404 }] });
  assert.equal((await checkDoors(ctxOf(w), STAGING_DOORS, clock())).ok, false);
});

test("given a door that leads nowhere, the check fails at once, and never names a Page's address", async () => {
  for (const status of [404, 302, 500]) {
    const c = clock();
    assert.deepEqual(await checkDoors(ctxOf(doorWorld([PAGE], { "/pages/about": [{ status }] })), PRODUCTION_DOORS, c), { ok: false, detail: `a link on / to /pages/... answered ${status}` });
    assert.equal(c.now(), 0);
  }
  const lost = { ...PAGE, body: NEWCOMERS.replaceAll(' id="connect"', "") };
  assert.deepEqual(await checkDoors(ctxOf(doorWorld([lost])), STAGING_DOORS, clock()), { ok: false, detail: "a link on / names a place that isn't on /" });
  const elsewhere = { ...PAGE, body: NEWCOMERS.replaceAll(U("/pages/about"), U("/pages/about#work")) };
  assert.equal((await checkDoors(ctxOf(doorWorld([elsewhere])), STAGING_DOORS, clock())).detail, "a link on / names a place that isn't on /pages/...");
  assert.equal((await checkDoors(ctxOf(doorWorld([elsewhere], { "/pages/about": [{ body: '<h2 id="work">Work</h2>' }] })), STAGING_DOORS, clock())).ok, true);
  assert.deepEqual(await checkDoors(ctxOf(doorWorld([{ status: 503 }])), STAGING_DOORS, clock()), { ok: false, detail: "/ answered 503" });
});

test("given a page that is late, the check asks again, and fails once its time is up", async () => {
  const w = doorWorld([PAGE], { "/pages/about": [{ status: 503 }, { status: 503 }, {}] });
  const c = clock();
  const r = await checkDoors(ctxOf(w), STAGING_DOORS, c);
  assert.deepEqual([r.ok, w.count("/pages/about"), w.count("/"), c.now()], [true, 3, 1, 10_000]);
  const never = clock();
  // Both waits come out of the same time.
  assert.deepEqual(await checkDoors(ctxOf(doorWorld([FROM_CONFIG, PAGE], { "/pages/about": [{ status: 503 }] })), STAGING_DOORS, never), { ok: false, detail: "a link on / to /pages/... answered 503" });
  assert.equal(never.now(), ASK_FOR_MS);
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

test("security: given an inline script on the chat page, the failure is final; a page that only lacks something may be asked again (FU-1073)", async () => {
  const page = (body) => ({ fetch: async () => new Response(body, { status: 200 }) });
  const scripted = await chat("overture.chat-page").run(ctxOf(page("<script>alert(1)</script>")));
  assert.match(scripted.detail, /an inline script$/);
  assert.equal(scripted.final, true);
  const old = await chat("overture.chat-page").run(ctxOf(page('<script src="/connect/assets/old.js"></script>')));
  assert.deepEqual([old.ok, old.final], [false, undefined]);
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

// FUG-0019: a draft's page, asked for with a link that nobody made. The answers are Overture's own page and headers.
const draftLink = scenarios.find((s) => s.id === "overture.draft-link");
const productionDraftLink = productionScenarios.find((s) => s.id === "production.draft-link");
const NO_LINK = { lockdown: "off", draft: "not_found" };
/** A site that answers with each of `answers` in turn and then the last one. */
function draftWorld(...answers) {
  const seen = [];
  return { seen, fetch: async (url, init) => { seen.push({ path: new URL(url).pathname, headers: init.headers }); return answers[Math.min(seen.length, answers.length) - 1](); } };
}

test("given a draft link that nobody made, the check asks for it once, in a real one's form, through Access on staging and with no credential on production, and passes on the draft page's own 404", async () => {
  // The form Fugue's isLinkSecret takes; another one never gets past Cadence.
  assert.match(NO_SUCH_DRAFT, /^\/draft\/[A-Za-z0-9_-]{43}$/);
  assert.deepEqual([draftLink.environments, draftLink.needs, productionDraftLink.needs], [["staging"], ["access"], []]);
  assert.deepEqual(draftLink.targets(ctxOf(staging(), ["cadence"])), []);
  for (const [s, access] of [[draftLink, true], [productionDraftLink, false]]) {
    const w = draftWorld(() => draftAnswerOf(NO_LINK, { "cf-cache-status": "DYNAMIC" }));
    assert.deepEqual(await s.run(ctxOf(w)), { ok: true, detail: "a draft link that nobody made got the draft page's own 404, which nothing keeps" });
    assert.deepEqual(w.seen.map((x) => x.path), [NO_SUCH_DRAFT]);
    assert.equal(Object.keys(w.seen[0].headers).some((h) => /^(cf-access-client|authorization)/i.test(h)), access, s.id);
  }
});

test("security: given a draft page that is kept, indexed, framed, scripted or not there, the check fails at once and says which", async () => {
  const csp = draftAnswerOf(NO_LINK).headers.get("content-security-policy");
  for (const [headers, why] of [
    [{ "cache-control": "no-store" }, /kept or changed/],
    [{ "cache-control": "no-transform" }, /kept or changed/],
    [{ "x-robots-tag": "all" }, /search engines/],
    [{ "content-security-policy": csp.replace("script-src 'none'", "script-src 'self'") }, /run a script/],
    [{ "content-security-policy": csp.replace("frame-ancestors 'none'", "") }, /be framed/],
    [{ "referrer-policy": "origin" }, /Referrer-Policy/],
    [{ "cf-cache-status": "HIT" }, /through a cache/],
    [{ "cf-cache-status": "MISS" }, /through a cache/],
    [{ age: "3" }, /through a cache/],
  ]) {
    const c = clock();
    const r = await checkDraft(ctxOf(draftWorld(() => draftAnswerOf(NO_LINK, headers))), {}, c);
    assert.deepEqual([r.ok, r.final, c.now()], [false, true, 0], JSON.stringify(headers));
    assert.match(r.detail, why);
  }
  // Closed, as before FUG-0019's last pull request: an unknown path's 404.
  const closed = await checkDraft(ctxOf(draftWorld(() => new Response("Not found.\n", { status: 404 }))), {}, clock());
  assert.deepEqual(closed, { ok: false, detail: "a draft link that nobody made answered 404, but not with the draft page's own words" });
  // Something served where a 404 belongs is final (FU-1073); no page at all may be asked again.
  for (const [status, final] of [[200, true], [302, true], [410, undefined], [522, undefined]]) {
    const r = await checkDraft(ctxOf(draftWorld(() => new Response(null, { status }))), {}, clock());
    assert.match(r.detail, new RegExp(`answered ${status}$`));
    assert.equal(r.final, final, String(status));
  }
});

test("given a Fugue that was asleep, the check asks again until its time is up; while the site is paused it passes at once and says so", async () => {
  const late = () => draftAnswerOf({ lockdown: "off", problem: "unavailable" });
  const c = clock();
  const w = draftWorld(late, late, () => draftAnswerOf(NO_LINK));
  assert.equal((await checkDraft(ctxOf(w), {}, c)).ok, true);
  assert.deepEqual([w.seen.length, c.now()], [3, 10_000]);
  const never = clock();
  assert.deepEqual(await checkDraft(ctxOf(draftWorld(late)), {}, never), { ok: false, detail: "a draft link that nobody made answered 503" });
  assert.equal(never.now(), ASK_FOR_MS);
  const paused = clock();
  assert.deepEqual(await checkDraft(ctxOf(draftWorld(() => draftAnswerOf({ lockdown: "on" }))), {}, paused), { ok: true, detail: "the site is paused, so no draft link was checked" });
  assert.equal(paused.now(), 0);
});
