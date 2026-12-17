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
