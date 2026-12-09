// OPS-0003: every case of INFRA-0004's minimal probe (probe.test.mjs, now
// gone), against the suite that replaced it. None dropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ROUTE_TABLE } from "../../../../../edge/packages/testkit/src/environments.ts";
import { routePaths } from "../../../../live/access/index.mjs";
import { runLive } from "../../../../live/lib/main.mjs";
import { sink, STAGING_COMPONENTS } from "./fake.mjs";

const res = (status, headers = {}, body = "") => new Response(status === 302 ? null : body, { status, headers });
const V = { POLYPHONY_STAGING_HOST: "staging.example.com", CF_ACCESS_CLIENT_ID: "sentinel-id-1", CF_ACCESS_CLIENT_SECRET: "sentinel-secret-2" };
function fakeFetch(answer) {
  const seen = [];
  return {
    seen,
    fetch: async (url, init = {}) => {
      seen.push({ url: String(url), headers: init.headers ?? {}, redirect: init.redirect });
      return answer(String(url), init.headers ?? {});
    },
  };
}
const withPair = (h) => h["CF-Access-Client-Id"] === "sentinel-id-1";
const LOGIN = { location: "https://t.cloudflareaccess.com/login" };
async function staging(f) {
  const s = sink();
  const code = await runLive({ argv: ["staging", "--select", "component:access"], vars: V, fetch: f.fetch, io: s.io, components: STAGING_COMPONENTS });
  return { code, text: s.all() };
}

test("given D-44's route table, the probe paths are every route's path, once", () => {
  const p = routePaths();
  assert.ok(p.includes("/mcp") && p.includes("/oauth") && p.includes("/") && p.includes("/llms.txt"));
  assert.equal(new Set(p).size, p.length);
  assert.equal(p.length, new Set(Object.values(ROUTE_TABLE).flatMap((rows) => rows.map((r) => r.path))).size);
});

test("given staging refuses without the CI token and lets it through with it, the staging access checks pass, every request https to staging and never following a redirect", async () => {
  const f = fakeFetch((url, h) => (withPair(h) ? res(404) : res(302, LOGIN)));
  const r = await staging(f);
  assert.equal(r.code, 0, r.text);
  assert.ok(f.seen.every((s) => s.redirect === "manual" && s.url.startsWith("https://staging.example.com/")));
});

test("security: given a staging path that answers without the CI token, the check fails naming the path", async () => {
  const f = fakeFetch((url, h) => (withPair(h) || url.endsWith("/llms.txt") ? res(200) : res(403)));
  const r = await staging(f);
  assert.equal(r.code, 1);
  assert.match(r.text, /FAIL access\.refuses-without-credentials: .*\/llms\.txt answered 200 without credentials/);
});

test("security: given Access refusing the CI token, the check fails; the token's values never appear in the output", async () => {
  const f = fakeFetch(() => res(403));
  const r = await staging(f);
  assert.equal(r.code, 1);
  assert.match(r.text, /FAIL access\.admits-ci-pair: .*Access refused CI's pair/);
  assert.ok(!r.text.includes("sentinel-id-1") && !r.text.includes("sentinel-secret-2"));
});

test("given no Workers, the production check of Workers' own hosts does nothing and says so", async () => {
  const f = fakeFetch(() => res(404));
  const s = sink();
  const code = await runLive({ argv: ["production", "--select", "component:reachability"], vars: { POLYPHONY_PRODUCTION_HOST: "example.com" }, fetch: f.fetch, io: s.io, components: { components: [], stagingOnly: [], held: [] } });
  assert.equal(code, 0, s.all());
  assert.match(s.all(), /ok reachability\.bypass-hosts: .* - none deployed/);
  assert.ok(f.seen.every((q) => !q.url.includes("workers.dev")));
});

test("given a production Worker, each route must answer below 500 and its workers.dev host must not answer", async () => {
  const one = { components: ["cadence"], stagingOnly: [], held: [] };
  const v = { POLYPHONY_PRODUCTION_HOST: "example.com", POLYPHONY_WORKERS_DEV_SUBDOMAIN: "acct", POLYPHONY_PREVIEW_VERSIONS: JSON.stringify({ "polyphony-cadence-production": ["0badc0de-1"] }) };
  const ok = fakeFetch((url) => (url.includes("workers.dev") ? res(404) : res(200)));
  const s = sink();
  assert.equal(await runLive({ argv: ["production", "--select", "component:reachability"], vars: v, fetch: ok.fetch, io: s.io, components: one }), 0, s.all());
  assert.ok(ok.seen.some((q) => q.url === "https://polyphony-cadence-production.acct.workers.dev/"));
  const bad = fakeFetch((url) => (url.includes("workers.dev") ? res(200) : res(502)));
  const s2 = sink();
  assert.equal(await runLive({ argv: ["production", "--select", "component:reachability"], vars: v, fetch: bad.fetch, io: s2.io, components: one }), 1);
  assert.match(s2.all(), /cadence: \/mcp answered 502/);
  assert.match(s2.all(), /cadence: its workers\.dev host answers/);
});
