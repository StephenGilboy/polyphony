// OPS-0003: the Cloudflare API read the staging job's reachability step needs:
// a Worker's live version ids (for its preview URL), with a stubbed fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cfApi } from "../../../deploy/lib/cf-api.mjs";

const TOKEN = "sentinel-token-value";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test("given a Worker's deployments, liveVersionIds answers the newest deployment's version ids", async () => {
  const seen = [];
  const api = cfApi({
    token: TOKEN,
    accountId: ACCOUNT,
    fetchImpl: async (url, init) => {
      seen.push({ url, auth: init.headers.Authorization });
      return answer(200, { result: { deployments: [{ versions: [{ version_id: "v-new-1", percentage: 90 }, { version_id: "v-new-2", percentage: 10 }] }, { versions: [{ version_id: "v-old", percentage: 100 }] }] } });
    },
  });
  assert.deepEqual(await api.liveVersionIds("polyphony-cadence-staging"), ["v-new-1", "v-new-2"]);
  assert.match(seen[0].url, /\/workers\/scripts\/polyphony-cadence-staging\/deployments$/);
  assert.equal(seen[0].auth, `Bearer ${TOKEN}`);
});

test("given a Worker that doesn't exist, liveVersionIds answers null; with no deployment, an empty list", async () => {
  assert.equal(await cfApi({ token: TOKEN, accountId: ACCOUNT, fetchImpl: async () => answer(404, {}) }).liveVersionIds("polyphony-x-staging"), null);
  assert.deepEqual(await cfApi({ token: TOKEN, accountId: ACCOUNT, fetchImpl: async () => answer(200, { result: { deployments: [] } }) }).liveVersionIds("polyphony-x-staging"), []);
});

test("security: given an API error, the error carries the status and a path with the account redacted, never the token or the account id", async () => {
  const api = cfApi({ token: TOKEN, accountId: ACCOUNT, fetchImpl: async () => answer(403, {}) });
  await assert.rejects(api.liveVersionIds("polyphony-cadence-staging"), (e) => {
    assert.match(e.message, /GET \/accounts\/<account>\/workers\/scripts\/polyphony-cadence-staging\/deployments answered 403/);
    assert.ok(!e.message.includes(TOKEN) && !e.message.includes(ACCOUNT));
    return true;
  });
});

// OPS-0004: the production jobs' pre-flight, before any plan or apply.
test("given the job's token, canReadNotificationPolicies answers true on 200 and false when Cloudflare refuses it (401, 403)", async () => {
  const seen = [];
  const api = (status) => cfApi({ token: TOKEN, accountId: ACCOUNT, fetchImpl: async (url) => (seen.push(url), answer(status, { result: [] })) });
  assert.equal(await api(200).canReadNotificationPolicies(), true);
  assert.match(seen[0], new RegExp(`/accounts/${ACCOUNT}/alerting/v3/policies$`));
  assert.equal(await api(403).canReadNotificationPolicies(), false);
  assert.equal(await api(401).canReadNotificationPolicies(), false);
});

test("security: given another API error, canReadNotificationPolicies throws with the status and the account redacted, never the token", async () => {
  const api = cfApi({ token: TOKEN, accountId: ACCOUNT, fetchImpl: async () => answer(500, {}) });
  await assert.rejects(api.canReadNotificationPolicies(), (e) => {
    assert.match(e.message, /GET \/accounts\/<account>\/alerting\/v3\/policies answered 500/);
    assert.ok(!e.message.includes(TOKEN) && !e.message.includes(ACCOUNT));
    return true;
  });
});

// OPS-0005: what the deploy's check for lost data reads of a store.
const pagesOf = (pages, seen = []) => cfApi({ token: TOKEN, accountId: ACCOUNT, fetchImpl: async (url, init) => {
  seen.push({ url: new URL(url), method: init?.method ?? "GET", body: init?.body });
  const page = pages[Number(new URL(url).searchParams.get("cursor") ?? 0)];
  return typeof page === "number" ? answer(page, {}) : answer(200, page);
} });
const LISTS = [["kvKeys", "name", "/storage/kv/namespaces/store/keys"], ["r2Keys", "key", "/r2/buckets/store/objects"]];

test("given a list whose first page is empty but has more, then its keys are found, and it is empty only when nothing follows", async () => {
  for (const [method, field, path] of LISTS) {
    const seen = [];
    const api = pagesOf([{ result: [], result_info: { cursor: "1" } }, { result: [{ [field]: "a/1" }], result_info: { cursor: "2" } }], seen);
    assert.deepEqual(await api[method]("store", "a/"), ["a/1"], method);
    assert.equal(seen.length, 2);
    assert.ok(seen[0].url.pathname.endsWith(path));
    for (const s of seen) assert.equal(s.url.searchParams.get("prefix"), "a/");
    assert.deepEqual(await pagesOf([{ result: [], result_info: { cursor: "" } }])[method]("store", ""), []);
    assert.deepEqual(await pagesOf([{ result: [] }])[method]("store", ""), []);
  }
});

test("security: given a store that is gone, refused, without a list or that never ends, then the keys are an error, never none", async () => {
  for (const [method] of LISTS) {
    for (const page of [404, 403, 500, {}]) await assert.rejects(pagesOf([page])[method]("store", ""), /Cloudflare API GET/, `${method} ${JSON.stringify(page)}`);
    const twice = { result: [], result_info: { cursor: "1" } };
    await assert.rejects(pagesOf([twice, twice])[method]("store", ""), /same page twice/);
  }
});

test("given a bucket, then r2MadeAt answers when it was made, null when there is none, and an error for anything else", async () => {
  assert.equal(await pagesOf([{ result: { creation_date: "2026-12-01T00:00:00.000Z" } }]).r2MadeAt("store"), Date.UTC(2026, 11, 1) / 1000);
  assert.equal(await pagesOf([404]).r2MadeAt("store"), null);
  await assert.rejects(pagesOf([{ result: {} }]).r2MadeAt("store"), /no creation_date/);
  await assert.rejects(pagesOf([403]).r2MadeAt("store"), /answered 403/);
});

test("given one statement, then d1Rows answers its rows, and a statement that failed is an error without its text", async () => {
  const seen = [];
  assert.deepEqual(await pagesOf([{ success: true, result: [{ success: true, results: [{ a: 1 }] }] }], seen).d1Rows("db", "SELECT 1"), [{ a: 1 }]);
  assert.deepEqual([seen[0].method, JSON.parse(seen[0].body)], ["POST", { sql: "SELECT 1" }]);
  for (const page of [404, { success: false, errors: [{ code: 7500, message: "near PRIVATE" }] }, { success: true, result: [{ success: false }] }]) {
    await assert.rejects(pagesOf([page]).d1Rows("db", "SELECT 1"), (e) => /Cloudflare API POST/.test(e.message) && !/PRIVATE/.test(e.message));
  }
});

test("given an R2 list that says it is complete, then a cursor beside it isn't followed", async () => {
  assert.deepEqual(await pagesOf([{ result: [], result_info: { cursor: "0", is_truncated: false } }]).r2Keys("store", ""), []);
  assert.deepEqual(await pagesOf([{ result: [], result_info: { cursor: "1", is_truncated: true } }, { result: [{ key: "a" }] }]).r2Keys("store", ""), ["a"]);
});

/** Answers each request with what `routes` has for "METHOD /path/after/the/account"; one that isn't there is a 404. */
const routed = (routes, calls = [], over = {}) => cfApi({ token: TOKEN, accountId: ACCOUNT, ...over, fetchImpl: async (url, init = {}) => {
  const { pathname } = new URL(url);
  const at = `${init.method ?? "GET"} ${pathname.slice(pathname.indexOf(ACCOUNT) + ACCOUNT.length)}`;
  calls.push({ at, body: init.body, headers: init.headers });
  const found = routes[at];
  return typeof found === "number" ? answer(found, {}) : found === undefined ? answer(404, {}) : answer(200, found);
} });

test("given a Worker, then workerBindings names what its live version is bound to, null when there is no Worker, and an error for anything else", async () => {
  const bindings = [{ type: "d1", name: "DB", id: "old-name-for-it", database_id: "d" }, { type: "kv_namespace", name: "KV", namespace_id: "k" }, { type: "r2_bucket", name: "R2", bucket_name: "r" }, { type: "secret_text", name: "S" }];
  const live = { "GET /workers/scripts/w/deployments": { result: { deployments: [{ versions: [{ version_id: "v2" }] }, { versions: [{ version_id: "v1" }] }] } } };
  const calls = [];
  assert.deepEqual(await routed({ ...live, "GET /workers/scripts/w/versions/v2": { result: { resources: { bindings } } } }, calls).workerBindings("w"), [{ type: "d1", name: "DB", resource: "d" }, { type: "kv_namespace", name: "KV", resource: "k" }, { type: "r2_bucket", name: "R2", resource: "r" }, { type: "secret_text", name: "S", resource: undefined }]);
  assert.equal(calls.length, 2, "and nothing asks for the Worker's settings, which Cloudflare calls deprecated");
  assert.deepEqual(await routed({ ...live, "GET /workers/scripts/w/versions/v2": { result: { resources: {} } } }).workerBindings("w"), [], "one with no bindings");
  assert.equal(await routed({}).workerBindings("w"), null);
  for (const routes of [{ "GET /workers/scripts/w/deployments": 403 }, { "GET /workers/scripts/w/deployments": { result: {} } }, live, { ...live, "GET /workers/scripts/w/versions/v2": 500 }, { ...live, "GET /workers/scripts/w/versions/v2": { result: {} } }]) {
    await assert.rejects(routed(routes).workerBindings("w"), /Cloudflare API GET/);
  }
});

test("given many KV keys, then they are listed over every page, read, written and deleted at once, and one that Cloudflare leaves out is an error that names no key", async () => {
  const store = "/storage/kv/namespaces/store";
  assert.deepEqual(await pagesOf([{ result: [{ name: "a", expiration: 5 }], result_info: { cursor: "1" } }, { result: [{ name: "b" }], result_info: { cursor: "" } }]).kvList("store"), [{ name: "a", expiration: 5 }, { name: "b" }]);
  const calls = [];
  const api = routed({ [`POST ${store}/bulk/get`]: { success: true, result: { values: { a: "1", b: null } } }, [`PUT ${store}/bulk`]: { success: true, result: { unsuccessful_keys: [] } }, [`POST ${store}/bulk/delete`]: { success: true, result: null } }, calls);
  assert.deepEqual([...(await api.kvGetMany("store", ["a", "b", "toString"]))], [["a", "1"], ["b", null], ["toString", null]]);
  const entries = Array.from({ length: 10_001 }, (_, i) => ({ key: `k${i}`, value: "v", metadata: { i } }));
  await api.kvPutMany("store", entries);
  await api.kvDeleteMany("store", ["a", "b"]);
  await api.kvPutMany("store", []);
  assert.deepEqual(calls.slice(1).map((c) => JSON.parse(c.body)), [entries.slice(0, 10_000), entries.slice(10_000), ["a", "b"]]);
  const left = routed({ [`PUT ${store}/bulk`]: { success: true, result: { unsuccessful_keys: ["PRIVATE"] } }, [`POST ${store}/bulk/delete`]: { success: false, errors: [{ message: "PRIVATE" }] } });
  for (const f of [(a) => a.kvPutMany("store", [{ key: "PRIVATE", value: "PRIVATE" }]), (a) => a.kvDeleteMany("store", ["PRIVATE"])]) {
    await assert.rejects(f(left), (e) => /Cloudflare API (PUT|POST)/.test(e.message) && !/PRIVATE/.test(e.message));
  }
});

test("given an R2 object, then it is put under its own path with its type, and listed with its size and MD5", async () => {
  const calls = [];
  const bytes = new TextEncoder().encode("PRIVATE");
  const api = routed({ "PUT /r2/buckets/store/objects/posts/a%20b": { success: true } }, calls);
  await api.r2Put("store", "posts/a b", bytes, "text/markdown");
  await api.r2Put("store", "posts/a b", bytes);
  assert.deepEqual(calls.map((c) => [c.body, c.headers["Content-Type"]]), [[bytes, "text/markdown"], [bytes, undefined]]);
  await assert.rejects(api.r2Put("store", "other", bytes), (e) => /Cloudflare API PUT .* answered 404/.test(e.message) && !/PRIVATE/.test(e.message));
  assert.deepEqual([...(await pagesOf([{ result: [{ key: "a", size: 3, etag: "m" }] }]).r2Objects("store", ""))], [["a", { size: 3, md5: "m" }]]);
});

test("given several SELECTs, then d1Reads answers each one's rows, and one that failed is an error", async () => {
  const path = "POST /d1/database/db/query";
  assert.deepEqual(await routed({ [path]: { success: true, result: [{ success: true, results: [{ a: 1 }] }, { success: true, results: [] }] } }).d1Reads("db", ["SELECT 1", "SELECT 2"]), [[{ a: 1 }], []]);
  await assert.rejects(routed({ [path]: { success: true, result: [{ success: true, results: [] }] } }).d1Reads("db", ["SELECT 1", "SELECT 2"]), /did not run every statement/);
});

test("given Cloudflare says there were too many requests, then the same request waits as long as it is told, a minute when it isn't, and gives up after four", async () => {
  for (const [header, waited] of [["7", 7000], ["9999", 330_000], [null, 60_000]]) {
    const waits = [];
    let asked = 0;
    const api = (busy) => cfApi({ token: TOKEN, accountId: ACCOUNT, wait: async (ms) => waits.push(ms), fetchImpl: async () => ((asked += 1) <= busy ? new Response("", { status: 429, headers: header === null ? {} : { "retry-after": header } }) : new Response("text")) });
    assert.equal(await api(2).kvGet("store", "a"), "text");
    assert.deepEqual(waits, [waited, waited]);
    asked = 0;
    await assert.rejects(api(Infinity).kvGet("store", "a"), /answered 429/);
    assert.equal(asked, 4);
  }
});

test("given one KV key, then it is read as text, null when it isn't there, put and deleted, and a refusal is an error without its value", async () => {
  const calls = [];
  const api = (status) => cfApi({ token: TOKEN, accountId: ACCOUNT, fetchImpl: async (url, init = {}) => (calls.push([init.method ?? "GET", new URL(url).pathname, init.body]), new Response("text", { status })) });
  assert.equal(await api(200).kvGet("store", "a/b"), "text");
  assert.equal(await api(404).kvGet("store", "a"), null);
  await api(200).kvPut("store", "a", "PRIVATE");
  await api(200).kvDelete("store", "a");
  assert.deepEqual(calls.map(([method, path]) => `${method} ${path.slice(path.indexOf("/storage"))}`), ["GET /storage/kv/namespaces/store/values/a%2Fb", "GET /storage/kv/namespaces/store/values/a", "PUT /storage/kv/namespaces/store/values/a", "DELETE /storage/kv/namespaces/store/values/a"]);
  assert.equal(calls[2][2], "PRIVATE");
  for (const f of [(a) => a.kvGet("s", "k"), (a) => a.kvPut("s", "k", "PRIVATE"), (a) => a.kvDelete("s", "k")]) await assert.rejects(f(api(403)), (e) => /answered 403/.test(e.message) && !/PRIVATE/.test(e.message));
  for (const f of [(a) => a.kvPut("s", "k", "v"), (a) => a.kvDelete("s", "k")]) await assert.rejects(f(api(404)), /answered 404/);
});
