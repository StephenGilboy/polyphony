// INFRA-0002: the plan summary prints addresses and actions, never values,
// and the apply check refuses deletes and replaces unless named.
import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizePlan, refusedDestroys, formatSummary } from "../../../infra/lib/plan-summary.mjs";

const SENTINEL = "sentinel-value-7f3a";
const rc = (address, actions, mode = "managed") => ({ address, mode, change: { actions, before: { secret: SENTINEL }, after: { secret: SENTINEL } } });

test("security: given a plan whose attributes hold a secret, the summary never prints a value", () => {
  const s = summarizePlan({ resource_changes: [rc("module.dns.cloudflare_dns_record.this[\"host\"]", ["update"])], resource_drift: [rc("a.b", ["update"])], variables: { state_passphrase: { value: SENTINEL } } });
  const text = formatSummary(s).join("\n") + JSON.stringify(s);
  assert.ok(!text.includes(SENTINEL));
  assert.match(text, /update: module\.dns\.cloudflare_dns_record\.this\["host"\]/);
});

test("given a plan with no changes, the summary is empty", () => {
  const s = summarizePlan({ resource_changes: [rc("a.b", ["no-op"]), rc("data.c.d", ["read"], "data")], output_changes: { zone_facts: { actions: ["no-op"], before: SENTINEL, after: SENTINEL } } });
  assert.deepEqual(s, { changes: [], drift: [], outputs: [] });
});

test("given a resource changed by hand, the drift is named by address", () => {
  const s = summarizePlan({ resource_drift: [rc("module.dns.cloudflare_dns_record.this[\"host\"]", ["update"])], resource_changes: [] });
  assert.deepEqual(s.drift.map((d) => d.address), ['module.dns.cloudflare_dns_record.this["host"]']);
});

test("given a plan that deletes or replaces, the apply check refuses it unless named", () => {
  const s = summarizePlan({ resource_changes: [rc("a.del", ["delete"]), rc("a.rep", ["delete", "create"]), rc("a.rep2", ["create", "delete"]), rc("a.up", ["update"])] });
  assert.deepEqual(refusedDestroys(s).map((r) => r.address), ["a.del", "a.rep", "a.rep2"]);
  assert.deepEqual(refusedDestroys(s, ["a.del", "a.rep"]).map((r) => r.address), ["a.rep2"]);
});

test("given a resource that is only being imported (no-op with importing), it is an import change", () => {
  const imp = { ...rc("cloudflare_r2_bucket.state[\"shared\"]", ["no-op"]), change: { actions: ["no-op"], importing: { id: SENTINEL } } };
  const upd = { ...rc("a.up", ["update"]), change: { actions: ["update"], importing: { id: "x" } } };
  const s = summarizePlan({ resource_changes: [imp, upd] });
  assert.deepEqual(s.changes, [{ address: 'cloudflare_r2_bucket.state["shared"]', action: "import" }, { address: "a.up", action: "import,update" }]);
  assert.ok(!formatSummary(s).join("\n").includes(SENTINEL));
  assert.deepEqual(refusedDestroys(s), []);
});

test("given output changes, those that aren't no-op are named without their values", () => {
  const s = summarizePlan({ resource_changes: [], output_changes: { zone_facts: { actions: ["update"], before: SENTINEL, after: SENTINEL }, zone_id: { actions: ["no-op"] }, gone: { actions: ["delete"] } } });
  assert.deepEqual(s.outputs, [{ name: "zone_facts", action: "update" }, { name: "gone", action: "delete" }]);
  const text = formatSummary(s).join("\n");
  assert.match(text, /output update: zone_facts/);
  assert.ok(!text.includes(SENTINEL));
  assert.deepEqual(refusedDestroys(s), [], "an output going away deletes nothing in the account");
});
