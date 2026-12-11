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
