// OPS-0003: the suite's one way to make a request. Never follows a redirect,
// https only, and CI's Access pair only to the configured staging host
// exactly. Security scenarios (D-35): the attacker controls a redirect target
// or a look-alike host and wants the pair.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_REQUEST_TIMEOUT_MS, createHttp, refusedBy } from "../../../../live/lib/http.mjs";

const PAIR = { clientId: "id-sentinel.access", clientSecret: "cfast_secretsentinel" };
function recorder(answer = () => new Response(null, { status: 302, headers: { location: "https://evil.test/steal" } })) {
  const seen = [];
  return {
    seen,
    fetch: async (url, init) => {
      seen.push({ url: String(url), init });
      return answer(url, init);
    },
  };
}
const carries = (r) => r.seen.some((q) => Object.keys(q.init.headers ?? {}).some((h) => /^cf-access-client/i.test(h)));

test("security: given a redirect, the request is not followed and the pair is sent once, to staging only", async () => {
  const r = recorder();
  const http = createHttp({ fetch: r.fetch, stagingHost: "staging.example.test", access: PAIR });
  const res = await http.request("https://staging.example.test/mcp", { withAccess: true });
  assert.equal(res.status, 302);
  assert.equal(r.seen.length, 1);
  assert.equal(r.seen[0].init.redirect, "manual");
  assert.equal(r.seen[0].init.headers["CF-Access-Client-Id"], PAIR.clientId);
});

test("security: given plain http, the request is refused before anything is sent", async () => {
  const r = recorder();
  const http = createHttp({ fetch: r.fetch, stagingHost: "staging.example.test", access: PAIR });
  await assert.rejects(http.request("http://staging.example.test/mcp", { withAccess: true }), /https/);
  await assert.rejects(http.request("http://example.test/"), /https/);
  assert.equal(r.seen.length, 0);
});

test("security: given a host that isn't exactly staging's, the pair is never attached", async () => {
  for (const url of [
    "https://staging.example.test.evil.test/mcp",
    "https://xstaging.example.test/mcp",
    "https://evil.staging.example.test/mcp",
    "https://example.test/mcp",
    "https://polyphony-cadence-staging.sub.workers.dev/",
    "https://user:pw@staging.example.test/mcp",
    "https://staging.example.test:8443/mcp",
  ]) {
    const r = recorder();
    const http = createHttp({ fetch: r.fetch, stagingHost: "staging.example.test", access: PAIR });
    await assert.rejects(http.request(url, { withAccess: true }), /Access pair/, url);
    assert.equal(carries(r), false, url);
  }
});

test("security: given a caller that puts CF-Access-Client headers itself on a non-staging host, they are refused", async () => {
  const r = recorder();
  const http = createHttp({ fetch: r.fetch, stagingHost: "staging.example.test", access: PAIR });
  await assert.rejects(http.request("https://example.test/", { headers: { "cf-access-client-secret": "x" } }), /Access/);
  assert.equal(r.seen.length, 0);
});

test("given no pair configured, a request that asks for it is refused naming the need", async () => {
  const http = createHttp({ fetch: recorder().fetch, stagingHost: "staging.example.test", access: null });
  await assert.rejects(http.request("https://staging.example.test/mcp", { withAccess: true }), /Access pair/);
});

test("given a response, the request answers its status, header lookup and body text", async () => {
  const http = createHttp({ fetch: async () => new Response('{"error":"x"}', { status: 400, headers: { "content-type": "application/json" } }), stagingHost: "s.test", access: null });
  const res = await http.request("https://s.test/a");
  assert.equal(res.status, 400);
  assert.equal(res.header("Content-Type"), "application/json");
  assert.equal(res.body, '{"error":"x"}');
});

const r = (status, headers = {}, body = "") => ({ status, header: (n) => headers[n.toLowerCase()] ?? null, body });

test("given a file that isn't text, a request that asks for bytes gets them as they were sent", async () => {
  const file = new Uint8Array([0x89, 0x50, 0, 0xb0, 0xff]);
  const http = createHttp({ fetch: async () => new Response(file) });
  assert.deepEqual((await http.request("https://example.test/x", { bytes: true })).bytes, file);
  assert.equal((await http.request("https://example.test/x")).bytes, null);
});

test("given 401, 403 or a redirect to the Access team domain without a Worker's body, Access refused (FU-381); a Worker's JSON reason is the Worker's", () => {
  assert.equal(refusedBy(r(401, {}, "<html>")), "access");
  assert.equal(refusedBy(r(403, { "content-type": "text/html" }, "<html>Forbidden</html>")), "access");
  assert.equal(refusedBy(r(302, { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login?x" })), "access");
  assert.equal(refusedBy(r(302, { location: "https://team.cloudflareaccess.com.evil.test/" })), "other");
  assert.equal(refusedBy(r(302, { location: "https://elsewhere.example/" })), "other");
  assert.equal(refusedBy(r(403, { "content-type": "application/json" }, '{"error":"origin"}')), "worker");
  assert.equal(refusedBy(r(401, { "content-type": "application/json", "www-authenticate": "Bearer" }, '{"error":"unauthorized"}')), "worker");
  assert.equal(refusedBy(r(404, { "content-type": "application/json" }, '{"error":"not_found"}')), "worker");
  assert.equal(refusedBy(r(404)), "other");
  assert.equal(refusedBy(r(200)), "other");
});

// OVT-0007 PR 3 review: a request's own timeout has an upper bound (a streamed answer may wait at most 90 s).
test("given a request's own timeout, the maximum is accepted and anything above it, zero, negative or fractional is refused before any fetch", async () => {
  let fetched = 0;
  const http = createHttp({ fetch: async () => { fetched += 1; return new Response("ok", { status: 200 }); }, stagingHost: "staging.example.test" });
  assert.equal(MAX_REQUEST_TIMEOUT_MS, 90_000);
  assert.equal((await http.request("https://example.test/", { timeoutMs: MAX_REQUEST_TIMEOUT_MS })).status, 200);
  for (const bad of [MAX_REQUEST_TIMEOUT_MS + 1, 0, -1, 1.5, Number.NaN]) {
    await assert.rejects(http.request("https://example.test/", { timeoutMs: bad }), /own timeout must be a whole number of milliseconds up to the maximum/, String(bad));
  }
  assert.equal(fetched, 1);
});

// FU-989: right after a deploy a new route isn't on every Cloudflare server yet, and the origin's 522 or 523 answers.
const SETTLE_HOST = "example.test";
function settling(statuses, { ms = 10_000, everyMs = 1_000 } = {}) {
  let clock = 0;
  let asked = 0;
  const http = createHttp({
    fetch: async () => {
      const status = statuses[Math.min(asked, statuses.length - 1)];
      asked += 1;
      if (status === "timeout") {
        clock += 4_000;
        throw new DOMException("timed out", "TimeoutError");
      }
      return new Response(status >= 500 ? `error code: ${status}` : "ok", { status });
    },
    stagingHost: "staging.example.test",
    settle: { host: SETTLE_HOST, ms, everyMs, now: () => clock, sleep: async (t) => { clock += t; } },
  });
  return { http, asked: () => asked, clock: () => clock };
}

test("given a route still spreading (522, then 523), the request is asked again until a Worker answers, and the wait is counted", async () => {
  const s = settling([522, 523, 200]);
  assert.equal((await s.http.request(`https://${SETTLE_HOST}/x`)).status, 200);
  assert.equal(s.asked(), 3);
  assert.deepEqual(s.http.waited(), { requests: 1, ms: 2_000 });
});

test("security: given a path no Worker ever answers, the 522 is returned once the time is up, and later requests don't wait again", async () => {
  const s = settling([522]);
  assert.equal((await s.http.request(`https://${SETTLE_HOST}/x`)).status, 522);
  assert.equal(s.clock(), 10_000);
  const before = s.asked();
  assert.equal((await s.http.request(`https://${SETTLE_HOST}/y`)).status, 522);
  assert.equal(s.asked(), before + 1);
  assert.equal(s.clock(), 10_000);
});

test("given any other answer, another host, or a request that isn't a GET, nothing is asked twice", async () => {
  for (const status of [200, 404, 500, 502, 503, 521, 524]) {
    const s = settling([status, 200]);
    assert.equal((await s.http.request(`https://${SETTLE_HOST}/x`)).status, status);
    assert.equal(s.asked(), 1, String(status));
  }
  const other = settling([522, 200]);
  assert.equal((await other.http.request("https://x.other.test/")).status, 522);
  const post = settling([522, 200]);
  assert.equal((await post.http.request(`https://${SETTLE_HOST}/x`, { method: "POST", body: "{}" })).status, 522);
  const off = createHttp({ fetch: async () => new Response("", { status: 522 }), stagingHost: "staging.example.test" });
  assert.equal((await off.request(`https://${SETTLE_HOST}/x`)).status, 522);
  assert.deepEqual(off.waited(), { requests: 0, ms: 0 });
});

test("security: given requests that each wait a little, their waits add up to the one allowance, and the last gets only what is left", async () => {
  // The first is answered after 4 s of the 10; the second never is.
  const s = settling([522, 522, 522, 522, 200, 522]);
  assert.equal((await s.http.request(`https://${SETTLE_HOST}/x`)).status, 200);
  assert.deepEqual(s.http.waited(), { requests: 1, ms: 4_000 });
  assert.equal((await s.http.request(`https://${SETTLE_HOST}/y`)).status, 522);
  assert.equal(s.clock(), 10_000);
  assert.deepEqual(s.http.waited(), { requests: 2, ms: 10_000 });
});

test("security: given a repeat that times out, the error reaches the caller and its time counts, so later requests have only what is left", async () => {
  // 1 s of waiting and a repeat that takes 4 s to time out: 5 of the 10 are gone.
  const s = settling([522, "timeout", 522]);
  await assert.rejects(s.http.request(`https://${SETTLE_HOST}/x`), { name: "TimeoutError" });
  assert.deepEqual(s.http.waited(), { requests: 1, ms: 5_000 });
  assert.equal((await s.http.request(`https://${SETTLE_HOST}/y`)).status, 522);
  assert.equal(s.clock(), 10_000);
  assert.deepEqual(s.http.waited(), { requests: 2, ms: 10_000 });
});
