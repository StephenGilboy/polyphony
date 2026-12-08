// INFRA-0004: the live-check hook's minimal probe (OPS-0003 replaces it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { accessRefused, probePaths, runStaging, runProduction } from "../../../../live/hook/probe.mjs";

const res = (status, location) => ({ status, headers: { get: (h) => (h.toLowerCase() === "location" ? (location ?? null) : null) } });

test("given 401, 403 or a redirect to the Access team domain, it is an Access refusal; anything else is not", () => {
  assert.equal(accessRefused(res(401)), true);
  assert.equal(accessRefused(res(403)), true);
  assert.equal(accessRefused(res(302, "https://team.cloudflareaccess.com/cdn-cgi/access/login?x")), true);
  assert.equal(accessRefused(res(302, "https://elsewhere.example/")), false);
  assert.equal(accessRefused(res(404)), false);
  assert.equal(accessRefused(res(200)), false);
});

test("given D-44's route table, the probe paths are every route's path, once", () => {
  const p = probePaths();
  assert.ok(p.includes("/mcp") && p.includes("/oauth") && p.includes("/") && p.includes("/llms.txt"));
  assert.equal(new Set(p).size, p.length);
});

function fakeFetch(answer) {
  const seen = [];
  return {
    seen,
    fetch: async (url, init) => {
      seen.push({ url, headers: init?.headers ?? {}, redirect: init?.redirect });
      return answer(url, init?.headers ?? {});
    },
  };
}

test("given staging refuses without the CI token and lets it through with it, the staging probe passes", async () => {
  const f = fakeFetch((url, h) => (h["CF-Access-Client-Id"] ? res(404) : res(302, "https://t.cloudflareaccess.com/login")));
  const r = await runStaging({ host: "staging.example.com", clientId: "id", clientSecret: "sec", fetch: f.fetch });
  assert.equal(r.ok, true, r.lines.join("\n"));
  assert.ok(f.seen.every((s) => s.redirect === "manual" && s.url.startsWith("https://staging.example.com/")));
});

test("security: given a staging path that answers without the CI token, the probe fails naming the path", async () => {
  const f = fakeFetch((url, h) => (h["CF-Access-Client-Id"] || url.endsWith("/llms.txt") ? res(200) : res(403)));
  const r = await runStaging({ host: "staging.example.com", clientId: "id", clientSecret: "sec", fetch: f.fetch });
  assert.equal(r.ok, false);
  assert.match(r.lines.join("\n"), /FAIL.*\/llms\.txt.*without the CI token/);
});

test("security: given Access refusing the CI token, the probe fails; the token's values never appear in its lines", async () => {
  const f = fakeFetch(() => res(403));
  const r = await runStaging({ host: "staging.example.com", clientId: "sentinel-id-1", clientSecret: "sentinel-secret-2", fetch: f.fetch });
  assert.equal(r.ok, false);
  const text = r.lines.join("\n");
  assert.match(text, /refused the CI token/);
  assert.ok(!text.includes("sentinel-id-1") && !text.includes("sentinel-secret-2"));
});

test("given no Workers, the production smoke check does nothing and says so", async () => {
  const f = fakeFetch(() => res(500));
  const r = await runProduction({ host: "example.com", components: [], fetch: f.fetch });
  assert.equal(r.ok, true);
  assert.deepEqual(f.seen, []);
  assert.match(r.lines.join("\n"), /no Workers: nothing to smoke-check/);
});

test("given a production Worker, each route must answer below 500 and its workers.dev host must not answer", async () => {
  const ok = fakeFetch((url) => (url.includes("workers.dev") ? res(404) : res(200)));
  const r = await runProduction({ host: "example.com", components: ["cadence"], workersDev: "acct", fetch: ok.fetch });
  assert.equal(r.ok, true, r.lines.join("\n"));
  assert.ok(ok.seen.some((s) => s.url === "https://polyphony-cadence-production.acct.workers.dev/"));
  const bad = fakeFetch((url) => (url.includes("workers.dev") ? res(200) : res(502)));
  const r2 = await runProduction({ host: "example.com", components: ["cadence"], workersDev: "acct", fetch: bad.fetch });
  assert.equal(r2.ok, false);
  assert.match(r2.lines.join("\n"), /\/mcp answered 502/);
  assert.match(r2.lines.join("\n"), /workers\.dev answers/);
});
