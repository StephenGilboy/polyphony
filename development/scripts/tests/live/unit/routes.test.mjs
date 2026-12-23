// PLAT-0020 PR 3 (D-372, B19): live checks generated from the route table.
// One scenario per row per environment; every production row is requested on
// staging too, through Access; production sends no credential. A route passes
// only when its Worker answered: below 500 with a Worker-set signal, and 200
// for a page production serves.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { ROUTE_TABLE } from "../../../../../edge/packages/testkit/src/environments.ts";
import { scenarios } from "../../../../live/routes/index.mjs";
import { assetScenarios, caught, isCatchAll, outsidePaths, outsideScenarios, queryScenarios, routeScenarios, slugOf } from "../../../../live/routes/scenarios.mjs";
import { createHttp } from "../../../../live/lib/http.mjs";
import { parseSelector, select } from "../../../../live/lib/runner.mjs";
import { scenarioProblems } from "../../../../live/lib/scenario.mjs";

const HOSTS = { staging: "staging.example.test", production: "example.test" };
const PAIR = { clientId: "0123456789abcdef0123456789abcdef.access", clientSecret: "route-test-sentinel-secret" };
const nosniff = { "x-content-type-options": "nosniff" };
const page = (status = 200) => new Response("<html>page</html>", { status, headers: { "content-type": "text/html", ...nosniff } });
const reason = (status, error) => new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } });
const origin522 = () => new Response("<html>origin unreachable</html>", { status: 522, headers: { "content-type": "text/html" } });

/** A world whose answers come from `answer(path)`; it records each request. */
function world(answer) {
  const seen = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    seen.push({ host: u.hostname, path: u.pathname, search: u.search, headers: init.headers ?? {} });
    return answer(u.pathname, u.hostname, u.search);
  };
  return { fetch, seen };
}
const ctxOf = (env, w, deployed = ["cadence", "fermata", "overture", "mail-capture", "motif-echo", "motif-tonic"], held = ["motif-fugue"]) => ({
  env,
  host: HOSTS[env],
  url: (p) => `https://${HOSTS[env]}${p}`,
  http: createHttp({ fetch: w.fetch, stagingHost: HOSTS.staging, access: PAIR }),
  components: { deployed, stagingOnly: [], held },
});
const byId = (id) => scenarios.find((s) => s.id === id);
const inEnv = (row, env) => !Array.isArray(row.environments) || row.environments.includes(env);
const rows = Object.entries(ROUTE_TABLE).flatMap(([component, rs]) => rs.map((row) => ({ component, row })));
const hasAccess = (h) => Object.keys(h).some((k) => /^cf-access-client-/i.test(k));

test("given the route table, there is one scenario per row per environment it serves, and every production row has a staging scenario too", () => {
  const expected = [];
  for (const { component, row } of rows.filter((r) => !isCatchAll(r.row))) {
    if (inEnv(row, "staging") || inEnv(row, "production")) expected.push(`routes.staging-${component}-${slugOf(row.path)}`);
    if (inEnv(row, "production")) expected.push(`routes.production-${component}-${slugOf(row.path)}`);
  }
  // FU-081/FU-481/FU-921: paths outside Overture's rows, its pages with a query string, and a page shell asset, in each environment.
  for (const env of ["staging", "production"]) expected.push(`routes.${env}-overture-query`, `routes.${env}-overture-outside-exact`, `routes.${env}-overture-asset`);
  assert.deepEqual(scenarios.map((s) => s.id).sort(), expected.sort());
  assert.ok(byId("routes.staging-overture-connect-assets"), "production's /connect/assets is asked on staging");
  assert.equal(byId("routes.production-overture-connect"), undefined, "a staging-only row is not asked on production");
  assert.ok(byId("routes.production-overture-chat"), "the released chat is asked on production (OVT-0007 PR 4)");
});

test("given the generated scenarios, each is well formed, ids are unique, staging ones need access and production ones nothing, and all run last", () => {
  const ids = new Set();
  for (const s of scenarios) {
    assert.deepEqual(scenarioProblems(s), [], s.id);
    assert.match(s.id, /^routes\.(staging|production)-[a-z0-9-]+$/);
    assert.ok(!ids.has(s.id), `duplicate ${s.id}`);
    ids.add(s.id);
    assert.equal(s.order, "last", s.id);
    assert.equal(s.boundary, "B19");
    const env = s.id.startsWith("routes.staging-") ? "staging" : "production";
    assert.deepEqual(s.environments, [env]);
    assert.deepEqual(s.needs, env === "staging" ? ["access"] : []);
  }
});

test("given the runs' selectors, staging-live selects every staging route scenario and the production job every production one", () => {
  const staging = select(scenarios, parseSelector("without-need:workers-dev"), "staging").map((s) => s.id);
  const production = select(scenarios, parseSelector("without-need:access"), "production").map((s) => s.id);
  assert.deepEqual(staging, scenarios.filter((s) => s.environments.includes("staging")).map((s) => s.id));
  assert.deepEqual(production, scenarios.filter((s) => s.environments.includes("production")).map((s) => s.id));
  assert.equal(select(scenarios, parseSelector("without-need:access"), "staging").length, 0, "no staging route scenario runs without the pair");
});

test("given staging, each route scenario asks its path through Access; a production page answering 200 passes, a prefix row answering a Worker's reason passes", async () => {
  const w = world((p) => (p === "/mcp" ? reason(405, "method_not_allowed") : page(200)));
  for (const id of ["routes.staging-overture-privacy", "routes.staging-cadence-mcp", "routes.staging-overture-connect-assets"]) {
    const r = await byId(id).run(ctxOf("staging", w));
    assert.equal(r.ok, true, `${id}: ${r.detail}`);
  }
  assert.deepEqual(w.seen.map((s) => s.path), ["/privacy", "/mcp", "/connect/assets"]);
  for (const s of w.seen) assert.ok(hasAccess(s.headers), s.path);
});

test("given a staging-only page not built yet (Overture's 404), its row passes below 500; a production page that answers 404 fails on either environment", async () => {
  const w = world(() => page(404));
  assert.equal((await byId("routes.staging-overture-llms-txt").run(ctxOf("staging", w))).ok, true);
  for (const [env, id] of [["staging", "routes.staging-overture-root"], ["production", "routes.production-overture-root"]]) {
    const r = await byId(id).run(ctxOf(env, w));
    assert.equal(r.ok, false, id);
    assert.match(r.detail, /^\/ answered 404, but production serves this page: it must answer 200$/);
  }
});

test("security: given a route that answers 5xx, no answer, or an answer no Worker set (the origin's 522, Access's redirect, a bare 200), the scenario fails", async () => {
  const s = byId("routes.production-cadence-mcp");
  const cases = [
    [() => reason(502, "bad_gateway"), /^\/mcp answered 502: no Worker answered$/],
    [origin522, /^\/mcp answered 522: no Worker answered$/],
    [() => new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login" } }), /^\/mcp answered 302 without a Worker's signal \(refused by access\)$/],
    [() => new Response("ok", { status: 200 }), /^\/mcp answered 200 without a Worker's signal \(refused by other\)$/],
    [() => { throw new TypeError("fetch failed: getaddrinfo ENOTFOUND example.test"); }, /^a request failed$/],
  ];
  for (const [answer, detail] of cases) {
    const r = await s.run(ctxOf("production", world(answer)));
    assert.equal(r.ok, false, String(detail));
    assert.match(r.detail, detail);
  }
});

test("security: given production, no route scenario sends an Access pair, even with one available; detail carries no host or body", async () => {
  const w = world(() => page(200));
  for (const s of scenarios.filter((x) => x.environments.includes("production"))) {
    const r = await s.run(ctxOf("production", w));
    assert.doesNotMatch(r.detail, /example\.test|<html>|route-test-sentinel/);
  }
  assert.ok(w.seen.length > 0);
  for (const s of w.seen) {
    assert.equal(s.host, HOSTS.production);
    assert.ok(!hasAccess(s.headers), s.path);
  }
});

test("given a Worker not deployed in the run's environment (held in both), its rows report none deployed", () => {
  const w = world(() => page(200));
  const without = ["cadence", "fermata", "mail-capture"];
  for (const env of ["staging", "production"]) {
    const ctx = ctxOf(env, w, without, ["overture"]);
    assert.deepEqual(byId(`routes.${env}-overture-root`).targets(ctx), []);
    assert.deepEqual(byId(`routes.${env}-cadence-mcp`).targets(ctx), ["cadence"]);
  }
});

test("given a table with a held Worker's row and a production-only row, the generator follows it", () => {
  const made = routeScenarios({ "motif-fugue": [{ path: "/blog", match: "prefix" }], overture: [{ path: "/x.md", match: "exact", environments: ["production"] }] }).map((s) => s.id);
  assert.deepEqual(made, ["routes.staging-motif-fugue-blog", "routes.staging-overture-x-md", "routes.production-motif-fugue-blog", "routes.production-overture-x-md"]);
  assert.equal(slugOf("/"), "root");
  assert.equal(slugOf("/.well-known/ai-catalog.json"), "well-known-ai-catalog-json");
});

// FU-081 / FU-481 / FU-921 (D-425): what no named row routes, the catch-all does, and Overture answers its 404.
test("given the route table, the paths asked outside the rows are each exact path plus x or /, and each row the environment doesn't route, and only the catch-all routes them", () => {
  for (const env of ["staging", "production"]) {
    const paths = outsidePaths(ROUTE_TABLE, env, "overture");
    for (const p of ["/x", "/index.mdx", "/index.md/", "/privacyx", "/privacy/", "/terms.md/"]) assert.ok(paths.includes(p), `${env}: ${p}`);
    for (const p of paths) assert.equal(caught(ROUTE_TABLE, env, p), false, `${env}: ${p}`);
  }
  const production = outsidePaths(ROUTE_TABLE, "production", "overture");
  for (const p of ["/connect", "/llms.txt", "/.well-known/ai-catalog.json", "/_mail-capture"]) assert.ok(production.includes(p), `staging-only ${p} is asked on production`);
  assert.ok(outsidePaths(ROUTE_TABLE, "staging", "overture").includes("/llms.txtx"), "a staging-only exact row is probed on staging");
  // A named prefix row catches every path that starts with it, so a near path it catches is never probed.
  assert.equal(caught(ROUTE_TABLE, "staging", "/connectx"), true);
  assert.equal(caught(ROUTE_TABLE, "production", "/connectx"), false);
  const table = { a: [{ path: "/p", match: "exact" }, { path: "/", match: "prefix" }], b: [{ path: "/px", match: "prefix" }] };
  assert.deepEqual(outsidePaths(table, "staging", "a"), ["/p/"]);
  assert.equal(outsideScenarios(table).length, 2, "one per environment, for the component with the catch-all");
  assert.deepEqual(outsideScenarios({ cadence: [{ path: "/mcp", match: "prefix" }] }), [], "a table with no catch-all has no outside scenario");
});

test("given paths outside the rows that Overture answers 404, the outside scenario passes on either environment, through Access on staging only", async () => {
  for (const env of ["staging", "production"]) {
    const w = world(() => page(404));
    const r = await byId(`routes.${env}-overture-outside-exact`).run(ctxOf(env, w));
    assert.equal(r.ok, true, `${env}: ${r.detail}`);
    assert.match(r.detail, /^\/x answered 404; \/index\.mdx answered 404/);
    assert.deepEqual(w.seen.map((s) => s.path), outsidePaths(ROUTE_TABLE, env, "overture"));
    for (const s of w.seen) assert.equal(hasAccess(s.headers), env === "staging", s.path);
  }
});

test("security: given a path outside the rows that no Worker answers (the origin's 522, a bare 404), or that is served or redirected, the outside scenario fails and names it", async () => {
  for (const [path, answer, detail] of [
    ["/x", origin522, /^\/x answered 522 without a Worker's signal, not Overture's 404$/],
    ["/x", () => new Response("nothing here", { status: 404 }), /^\/x answered 404 without a Worker's signal, not Overture's 404$/],
    ["/privacy/", () => page(200), /^\/privacy\/ answered 200, not Overture's 404$/],
    ["/llms.txt", () => page(200), /^\/llms\.txt answered 200, not Overture's 404$/],
    ["/x", () => new Response(null, { status: 301, headers: { location: "https://example.test/", ...nosniff } }), /^\/x answered 301, not Overture's 404$/],
  ]) {
    const r = await byId("routes.production-overture-outside-exact").run(ctxOf("production", world((p) => (p === path ? answer() : page(404)))));
    assert.equal(r.ok, false, String(detail));
    assert.match(r.detail, detail);
  }
});

// FU-921: a shared link carries tracking parameters (?fbclid=...), and an exact route misses them.
test("given every page production serves, the query scenario asks each with a query string and needs its Worker's 200, through Access on staging only", async () => {
  const pages = ROUTE_TABLE.overture.filter((r) => r.match === "exact" && inEnv(r, "production")).map((r) => r.path);
  for (const p of ["/", "/index.md", "/privacy", "/terms", "/robots.txt"]) assert.ok(pages.includes(p), p);
  for (const env of ["staging", "production"]) {
    const w = world(() => page(200));
    const r = await byId(`routes.${env}-overture-query`).run(ctxOf(env, w));
    assert.equal(r.ok, true, `${env}: ${r.detail}`);
    assert.deepEqual(w.seen.map((s) => s.path), pages);
    for (const s of w.seen) {
      assert.match(s.search, /^\?fbclid=/, s.path);
      assert.equal(hasAccess(s.headers), env === "staging", s.path);
    }
  }
  assert.deepEqual(queryScenarios({ cadence: [{ path: "/mcp", match: "prefix" }] }), [], "a component with no page has none");
});

test("given a page whose route misses a query string (the origin's 522), or that answers 404 or a bare 200 with one, the query scenario fails and names it", async () => {
  for (const [answer, detail] of [
    [origin522, /^\/\?fbclid=live-check answered 522: no Worker answered$/],
    [() => page(404), /^\/\?fbclid=live-check answered 404, but production serves this page: it must answer 200$/],
    [() => new Response("ok", { status: 200 }), /^\/\?fbclid=live-check answered 200 without a Worker's signal \(refused by other\)$/],
  ]) {
    const r = await byId("routes.production-overture-query").run(ctxOf("production", world((p, _h, search) => (p === "/" && search !== "" ? answer() : page(200)))));
    assert.equal(r.ok, false, String(detail));
    assert.match(r.detail, detail);
  }
});

test("given a page shell asset, the asset scenario asks a manifest file under /connect/assets/ and needs Overture's 200; a 522, a 404 or a bare 200 fails", async () => {
  const w = world(() => page(200));
  const r = await byId("routes.production-overture-asset").run(ctxOf("production", w));
  assert.equal(r.ok, true, r.detail);
  assert.match(w.seen[0].path, /^\/connect\/assets\/[^/]+$/);
  for (const answer of [origin522, () => page(404), () => new Response("ok", { status: 200 })]) {
    assert.equal((await byId("routes.staging-overture-asset").run(ctxOf("staging", world(answer)))).ok, false);
  }
  const none = assetScenarios({ path: "/connect/assets/", files: {} })[0];
  assert.match((await none.run(ctxOf("staging", w))).detail, /names no file/);
});
