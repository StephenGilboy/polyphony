// OPS-0003: each live scenario passes against the honest fake and fails,
// naming itself, against a fake that misbehaves in exactly the way it
// checks. Security scenarios (D-35): the attacker's request and the refusal
// the deployed system must give.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runLive } from "../../../../live/lib/main.mjs";
import { fakeWorld, vars, sink, skipAhead, WORKERS_DEV, STAGING_COMPONENTS, PRODUCTION_COMPONENTS, CI_ID, CI_SECRET } from "./fake.mjs";

async function run(env, selector, world, extraVars = {}, components) {
  const s = sink();
  const v = env === "staging" ? vars({ ...WORKERS_DEV, ...extraVars }) : { POLYPHONY_PRODUCTION_HOST: "example.test", ...extraVars };
  const code = await runLive({ argv: [env, "--select", selector], vars: v, fetch: world.fetch, io: s.io, settle: skipAhead(), components: components ?? (env === "staging" ? STAGING_COMPONENTS : PRODUCTION_COMPONENTS) });
  return { code, text: s.out.stdout.join("\n"), world };
}
const esc = (id) => id.replace(/\./g, "\\.");

// [misbehaviour, the scenario that must fail, the selector that runs it, env]
const CASES = [
  ["access-admits-all", "access.refuses-without-credentials", "component:access", "staging"],
  ["access-admits-all", "access.refuses-made-up-pair", "component:access", "staging"],
  ["access-admits-forged-assertion", "access.refuses-forged-assertion", "component:access", "staging"],
  ["access-refuses-ci", "access.admits-ci-pair", "component:access", "staging"],
  ["no-bearer-challenge", "cadence.smoke", "component:cadence", "staging"],
  ["path-variants-served", "cadence.path-variants", "component:cadence", "staging"],
  ["get-answers", "cadence.get-refused", "component:cadence", "staging"],
  ["reads-query-token", "cadence.query-token", "component:cadence", "staging"],
  ["query-token-case", "cadence.query-token", "component:cadence", "staging"],
  ["origin-ignored", "cadence.foreign-origin", "component:cadence", "staging"],
  ["any-content-type", "cadence.content-type", "component:cadence", "staging"],
  ["no-declared-bound", "cadence.oversize-declared", "component:cadence", "staging"],
  ["no-stream-bound", "cadence.oversize-streamed", "component:cadence", "staging"],
  ["bearer-admitted", "cadence.bad-bearers", "component:cadence", "staging"],
  ["assertion-trusted", "cadence.bad-bearers", "component:cadence", "staging"],
  ["garbage-oracle", "cadence.no-oracle", "component:cadence", "staging"],
  ["no-resource-metadata", "cadence.smoke", "component:cadence", "staging"],
  ["metadata-variants-served", "cadence.path-variants", "component:cadence", "staging"],
  ["metadata-wrong-resource", "cadence.metadata", "component:cadence", "staging"],
  ["metadata-foreign-server", "cadence.metadata", "component:cadence", "staging"],
  ["metadata-offline-access", "cadence.metadata", "component:cadence", "staging"],
  ["metadata-dormant-scope", "cadence.metadata", "component:cadence", "staging"],
  ["cadence-cacheable", "cadence.headers", "component:cadence", "staging"],
  ["cadence-sniffable", "cadence.headers", "component:cadence", "staging"],
  ["metadata-sniffable", "cadence.headers", "component:cadence", "staging"],
  ["workers-dev-answers", "reachability.bypass-hosts", "component:reachability", "staging"],
  ["preview-answers", "reachability.bypass-hosts", "component:reachability", "staging"],
  ["workers-dev-refuses", "reachability.bypass-hosts", "component:reachability", "staging"],
  ["preview-refuses", "reachability.bypass-hosts", "component:reachability", "staging"],
  ["cadence-on-production", "reachability.production-routes", "without-need:access", "production"],
];

for (const shape of ["redirect", "403", "401"]) {
  test(`given the honest system with Access refusing by ${shape}, every staging scenario passes`, async () => {
    const r = await run("staging", "without-need:workers-dev", fakeWorld({ accessShape: shape }));
    assert.equal(r.code, 0, r.text);
    const r2 = await run("staging", "component:reachability", fakeWorld({ accessShape: shape }));
    assert.equal(r2.code, 0, r2.text);
  });
}

test("given the honest production host, the production scenarios pass", async () => {
  const r = await run("production", "without-need:access", fakeWorld());
  assert.equal(r.code, 0, r.text);
});

for (const [misbehave, id, selector, env] of CASES) {
  test(`security: given a system where ${misbehave}, ${id} fails and the report names it`, async () => {
    const r = await run(env, selector, fakeWorld({ misbehave }));
    assert.equal(r.code, 1, r.text);
    assert.match(r.text, new RegExp(`^live-check: FAIL ${esc(id)}: `, "m"));
    assert.match(r.text, new RegExp(`^::error title=${esc(id)}::`, "m"));
  });
}

test("security: given Cadence's metadata wrong in a way no earlier version explains, a deploy's run asks it once; an old list of live Scopes is asked again (FU-1073)", async () => {
  for (const [misbehave, again] of [["metadata-wrong-resource", false], ["metadata-foreign-server", false], ["metadata-offline-access", false], ["metadata-private-scope", false], ["metadata-bearer-query", false], ["metadata-dormant-scope", true]]) {
    const r = await run("staging", "component:cadence", fakeWorld({ misbehave }));
    assert.equal(r.code, 1, misbehave);
    assert.equal(/asking again cadence\.metadata/.test(r.text), again, `${misbehave}: ${r.text}`);
  }
});

test("security: given a production Worker whose route answers 5xx, its route scenario fails naming the path", async () => {
  const one = { components: ["cadence"], stagingOnly: ["motif-echo"], held: [] };
  const r = await run("production", "component:routes", fakeWorld({ productionWorkers: true, misbehave: "production-5xx" }), {}, one);
  assert.equal(r.code, 1);
  assert.match(r.text, /FAIL routes\.production-cadence-mcp: .* - \/mcp answered 502: no Worker answered/);
});

test("security: the smoke sends an MCP initialize POST through Access with CI's pair and gets Cadence's own 401 Bearer challenge naming the metadata", async () => {
  const w = fakeWorld();
  const r = await run("staging", "component:cadence", w);
  assert.equal(r.code, 0, r.text);
  const smoke = w.seen.find((q) => q.method === "POST" && q.url === "https://staging.example.test/mcp" && q.headers.authorization === undefined);
  assert.ok(smoke, "no initialize POST to /mcp");
  assert.equal(smoke.headers["cf-access-client-id"], CI_ID);
  assert.equal(smoke.headers["content-type"], "application/json");
});

test("security: no request carries a token in a query string other than the query-token scenario's own, and none follows a redirect", async () => {
  const w = fakeWorld();
  await run("staging", "without-need:workers-dev", w);
  await run("staging", "component:reachability", w);
  assert.ok(w.seen.every((q) => q.redirect === "manual"));
  const withQuery = w.seen.filter((q) => /access_token/i.test(new URL(q.url).search));
  assert.ok(withQuery.length >= 2 && withQuery.every((q) => new URL(q.url).pathname === "/mcp"));
});

test("security: CI's Access pair goes only to the staging host, never to production, workers.dev or preview URLs", async () => {
  const w = fakeWorld();
  await run("staging", "without-need:workers-dev", w);
  await run("staging", "component:reachability", w);
  await run("production", "without-need:access", w, vars());
  const carried = w.seen.filter((q) => q.headers["cf-access-client-id"] === CI_ID || q.headers["cf-access-client-secret"] === CI_SECRET);
  assert.ok(carried.length > 0);
  assert.ok(carried.every((q) => q.host === "staging.example.test" && q.url.startsWith("https://")));
  assert.ok(w.seen.filter((q) => q.host !== "staging.example.test").every((q) => !Object.keys(q.headers).some((h) => h.startsWith("cf-access-client"))));
});

test("security: on a run that sends no Sign-in mail, the suite holds no Polyphony token and has no source for one: every bearer it sends is a made-up value", async () => {
  const w = fakeWorld();
  await run("staging", "without-need:workers-dev", w);
  const bearers = new Set(w.seen.map((q) => q.headers.authorization).filter(Boolean));
  assert.ok(bearers.size >= 2);
  for (const b of bearers) assert.match(b, /^Bearer (garbage-|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.forged)/);
});

// FU-680: the first production run (49054720131) failed here because the
// production host had no DNS record yet, so every route request threw.
test("given a production host that doesn't resolve and no production Worker, production-routes passes: no staging-only or held Worker answers there", async () => {
  const r = await run("production", "without-need:access", fakeWorld({ productionUnresolved: true }));
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /^live-check: ok reachability\.production-routes: .*not answering on/m);
});

test("security: given a production Worker whose host doesn't resolve, its route scenarios fail", async () => {
  const one = { components: ["cadence"], stagingOnly: ["motif-echo"], held: [] };
  const r = await run("production", "component:routes", fakeWorld({ productionUnresolved: true }), {}, one);
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /FAIL routes\.production-cadence-mcp: .* - a request failed/);
});
