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

test("given a Worker, then workerBindings names what it is bound to, null when there is none, and an error for anything else", async () => {
  const bindings = [{ type: "d1", name: "DB", id: "d" }, { type: "kv_namespace", name: "KV", namespace_id: "k" }, { type: "r2_bucket", name: "R2", bucket_name: "r" }, { type: "secret_text", name: "S" }];
  const seen = [];
  assert.deepEqual(await pagesOf([{ result: { bindings } }], seen).workerBindings("w"), [{ type: "d1", name: "DB", resource: "d" }, { type: "kv_namespace", name: "KV", resource: "k" }, { type: "r2_bucket", name: "R2", resource: "r" }, { type: "secret_text", name: "S", resource: undefined }]);
  assert.ok(seen[0].url.pathname.endsWith("/workers/scripts/w/settings"));
  assert.equal(await pagesOf([404]).workerBindings("w"), null);
  for (const page of [403, 500, { result: {} }]) await assert.rejects(pagesOf([page]).workerBindings("w"), /Cloudflare API GET/);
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
