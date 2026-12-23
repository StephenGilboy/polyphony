// INFRA-0002: the plan summary prints addresses and actions, never values,
// and the apply check refuses deletes and replaces unless named.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WAITING_OUTPUTS, summarizePlan, refusedDestroys, formatSummary, changedAttributes } from "../../../infra/lib/plan-summary.mjs";
import { declaredQueueUse } from "../../../infra/lib/queue-use.mjs";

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
  assert.deepEqual(s, { changes: [], drift: [], ignoredDrift: [], outputs: [] });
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
  assert.deepEqual(s.changes, [{ address: 'cloudflare_r2_bucket.state["shared"]', action: "import", destroys: false }, { address: "a.up", action: "import,update", destroys: false }]);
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

test("given an import that also replaces (delete,create with importing), the apply check refuses it unless named", () => {
  const addr = 'cloudflare_r2_bucket.state["shared"]';
  for (const actions of [["delete", "create"], ["create", "delete"]]) {
    const imp = { ...rc(addr, actions), change: { actions, importing: { id: SENTINEL } } };
    const s = summarizePlan({ resource_changes: [imp] });
    assert.deepEqual(refusedDestroys(s).map((r) => r.address), [addr], `${actions} with importing must be refused`);
    assert.deepEqual(refusedDestroys(s, [addr]), [], "allowed when named with --allow-destroy");
    assert.ok(!formatSummary(s).join("\n").includes(SENTINEL));
  }
});

test("given an import that also deletes, the apply check refuses it unless named", () => {
  const imp = { ...rc("a.gone", ["delete"]), change: { actions: ["delete"], importing: { id: "x" } } };
  const s = summarizePlan({ resource_changes: [imp] });
  assert.deepEqual(refusedDestroys(s).map((r) => r.address), ["a.gone"]);
  assert.deepEqual(refusedDestroys(s, ["a.gone"]), []);
});

// The command line, as infra-apply.sh calls it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const CLI = fileURLToPath(new URL("../../../infra/lib/plan-summary.mjs", import.meta.url));
const ROOT = fileURLToPath(new URL("../../../../..", import.meta.url));
const run = (plan, ...args) => {
  const dir = mkdtempSync(join(tmpdir(), "plan-summary-"));
  try {
    writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
    const r = spawnSync(process.execPath, [CLI, join(dir, "plan.json"), ...args], { encoding: "utf8" });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
const applyCheck = (plan, ...args) => run(plan, "--apply-check", ...args);

test("given an import that also replaces, --apply-check refuses it, and allows it when named with --allow-destroy", () => {
  const addr = 'cloudflare_r2_bucket.state["shared"]';
  const plan = { resource_changes: [{ ...rc(addr, ["delete", "create"]), change: { actions: ["delete", "create"], importing: { id: "x" } } }] };
  const refused = applyCheck(plan);
  assert.equal(refused.code, 1, refused.out);
  assert.ok(refused.out.includes(`refused: ${addr} would be replaced`), refused.out);
  const allowed = applyCheck(plan, "--allow-destroy", addr);
  assert.equal(allowed.code, 0, allowed.out);
});

test("given tofu's exit 2 and a plan the summary can't name, --apply-check refuses and never says \"no changes\"", () => {
  const r = applyCheck({ resource_changes: [] }, "--tofu-exit", "2");
  assert.equal(r.code, 1, r.out);
  assert.ok(!/no changes/.test(r.out), r.out);
  assert.match(r.out, /tofu reports changes the summary doesn't name/);
});

test("given tofu's exit 0 and an empty plan, --apply-check has nothing to apply", () => {
  const r = applyCheck({ resource_changes: [] }, "--tofu-exit", "0");
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /no changes: nothing to apply/);
});

test("given an empty plan and no tofu exit code, --apply-check says only that nothing it can name changes", () => {
  const r = applyCheck({ resource_changes: [] });
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /nothing the summary can name/);
  assert.ok(!/no changes: nothing to apply/.test(r.out), r.out);
});

// INFRA-0005: renewal by a generation bump.
const TOKEN = (k) => `module.access.cloudflare_zero_trust_access_service_token.this["${k}"]`;
const GEN = (k) => `module.access.terraform_data.generation["${k}"]`;

test("security: given a token replaced by its own generation bump in the same plan, the apply check lets it through without --allow-destroy", () => {
  const plan = { resource_changes: [rc(GEN("ci"), ["update"]), rc(TOKEN("ci"), ["create", "delete"]), rc("module.access.cloudflare_zero_trust_access_policy.tokens", ["update"])] };
  assert.deepEqual(refusedDestroys(summarizePlan(plan)), []);
  const r = applyCheck(plan);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /allowed: .*this\["ci"\] is replaced by its generation bump/);
});

test("security: given a token replace with no generation change, or another token's generation change, the apply check refuses it", () => {
  for (const changes of [[rc(TOKEN("ci"), ["create", "delete"])], [rc(GEN("owner"), ["update"]), rc(TOKEN("ci"), ["create", "delete"])]]) {
    const s = summarizePlan({ resource_changes: changes });
    assert.deepEqual(refusedDestroys(s).map((x) => x.address), [TOKEN("ci")]);
  }
});

test("security: given a generation bump, a bare token delete and an application replace are still refused", () => {
  const s = summarizePlan({ resource_changes: [rc(GEN("ci"), ["update"]), rc(TOKEN("ci"), ["delete"]), rc("module.access.cloudflare_zero_trust_access_application.this", ["delete", "create"])] });
  assert.deepEqual(refusedDestroys(s).map((x) => x.address).sort(), [TOKEN("ci"), "module.access.cloudflare_zero_trust_access_application.this"].sort());
});

test("given an in-place update, the summary names the top-level attributes that change, and never a value", () => {
  const change = {
    address: 'module.storage.cloudflare_d1_database.this["fermata"]',
    mode: "managed",
    change: {
      actions: ["update"],
      before: { name: "db", read_replication: null, file_size: 1, secret: SENTINEL, tags: { [SENTINEL]: "x" } },
      after: { name: "db", read_replication: null, secret: SENTINEL, tags: { [SENTINEL]: "y" } },
      after_unknown: { read_replication: true, file_size: true, nested: { inner: false } },
    },
  };
  assert.deepEqual(changedAttributes(change.change), ["file_size (known after apply)", "read_replication (known after apply)", "tags"]);
  const s = summarizePlan({ resource_changes: [change], resource_drift: [{ ...change, change: { actions: ["update"], before: { a: 1 }, after: { a: 2 } } }] });
  const text = formatSummary(s).join("\n");
  assert.match(text, /^  update: module\.storage\.cloudflare_d1_database\.this\["fermata"\] \(changes: file_size \(known after apply\), read_replication \(known after apply\), tags\)$/m);
  assert.match(text, /^  drifted: module\.storage\.cloudflare_d1_database\.this\["fermata"\] \(update; changes: a\)$/m);
  assert.ok(!text.includes(SENTINEL), "neither a value nor a key inside an attribute is printed");
});

test("given an attribute only partly known after apply (a nested unknown), it is named as known after apply, and a nested false is not", () => {
  const change = {
    actions: ["update"],
    before: { read_replication: { mode: "disabled" }, settings: { a: 1 }, name: "db" },
    after: { read_replication: {}, settings: { a: 1 }, name: "db" },
    after_unknown: { read_replication: { mode: true }, settings: { a: false } },
  };
  assert.deepEqual(changedAttributes(change), ["read_replication (known after apply)"]);
  const s = summarizePlan({ resource_changes: [{ address: "a.d", mode: "managed", change }] });
  assert.deepEqual(formatSummary(s), ["  update: a.d (changes: read_replication (known after apply))"]);
});

test("given a create, a replace or a change with nothing to compare, no attribute list is added", () => {
  assert.deepEqual(changedAttributes({ actions: ["create"], before: null, after: { a: 1 } }), []);
  assert.deepEqual(changedAttributes({ actions: ["update"] }), []);
  const s = summarizePlan({ resource_changes: [{ address: "a.c", mode: "managed", change: { actions: ["create"], before: null, after: { a: 1 } } }] });
  assert.deepEqual(formatSummary(s), ["  create: a.c"]);
});

// FU-681: the first drift run after production's foundation apply failed on
// values the provider computes from use, not on any change by hand.
const driftOf = (address, type, before, after) => ({ address, type, mode: "managed", change: { actions: ["update"], before, after } });

test("given a D1 database whose size and table count moved, the drift check reports it as ignored, not drifted", () => {
  const s = summarizePlan({ resource_changes: [], resource_drift: [driftOf('module.storage.cloudflare_d1_database.this["fermata"]', "cloudflare_d1_database", { name: "f", file_size: 1, num_tables: 2 }, { name: "f", file_size: 9, num_tables: 3 })] });
  assert.deepEqual(s.drift, []);
  assert.deepEqual(formatSummary(s), ['  ignored drift: module.storage.cloudflare_d1_database.this["fermata"] (provider-computed: file_size, num_tables)']);
});

test("given notification policies whose timestamps moved, the drift is ignored", () => {
  const s = summarizePlan({ resource_drift: ["budget", "issues"].map((n) => driftOf(`module.observability.cloudflare_notification_policy.${n}`, "cloudflare_notification_policy", { enabled: true, created: "a", modified: "a" }, { enabled: true, created: "b", modified: "c" })) });
  assert.deepEqual(s.drift, []);
  assert.equal(s.ignoredDrift.length, 2);
});

test("security: given a computed attribute that moved alongside one changed by hand, the whole resource is drift", () => {
  const s = summarizePlan({ resource_drift: [driftOf("module.observability.cloudflare_notification_policy.budget", "cloudflare_notification_policy", { enabled: true, modified: "a" }, { enabled: false, modified: "b" })] });
  assert.deepEqual(s.drift.map((d) => d.attributes), [["enabled", "modified"]]);
  assert.deepEqual(s.ignoredDrift, []);
});

test("security: given another resource type with an attribute of a computed name, its drift still fails", () => {
  const s = summarizePlan({ resource_drift: [driftOf('module.dns.cloudflare_dns_record.this["host"]', "cloudflare_dns_record", { modified: "a" }, { modified: "b" })] });
  assert.equal(s.drift.length, 1);
});

test("security: given a drift with no attribute to name, it is never ignored", () => {
  const s = summarizePlan({ resource_drift: [{ address: 'module.storage.cloudflare_d1_database.this["fermata"]', type: "cloudflare_d1_database", mode: "managed", change: { actions: ["delete"], before: { file_size: 1 }, after: null } }] });
  assert.equal(s.drift.length, 1);
});

test("security: given only computed attributes changing in a planned update, the change is never filtered", () => {
  const s = summarizePlan({ resource_changes: [driftOf('module.storage.cloudflare_d1_database.this["fermata"]', "cloudflare_d1_database", { file_size: 1 }, { file_size: 2 })] });
  assert.equal(s.changes.length, 1);
});

test("given a drift entry without a type, the type comes from its address", () => {
  const { type, ...noType } = driftOf('module.storage.cloudflare_d1_database.this["fermata"]', "cloudflare_d1_database", { file_size: 1 }, { file_size: 2 });
  assert.equal(type, "cloudflare_d1_database");
  assert.equal(summarizePlan({ resource_drift: [noType] }).ignoredDrift.length, 1);
});

// FU-912: a queue's producers and consumers come from the Workers' own
// deploys (wrangler), so a binding this repo declares is no drift, and any
// other one is.
const QUEUE = 'module.storage.cloudflare_queue.this["fugue"]';
const DECLARED = { "polyphony-fugue-staging": { producers: ["polyphony-motif-fugue-staging"], consumers: [] } };
const queueState = (o = {}) => ({ queue_name: "polyphony-fugue-staging", producers: null, consumers: null, producers_total_count: 0, consumers_total_count: 0, modified_on: "a", ...o });
const bound = (o = {}) => queueState({ producers: [{ type: "worker", script: "polyphony-motif-fugue-staging" }], consumers: [], producers_total_count: 1, ...o });
const queuePlan = (after, before = queueState()) => summarizePlan({ resource_drift: [driftOf(QUEUE, "cloudflare_queue", before, after)] }, { queueUse: DECLARED });

test("given a queue whose only news is the producer the repo's own Worker binds, the drift is ignored", () => {
  const s = queuePlan(bound());
  assert.deepEqual(s.drift, []);
  assert.deepEqual(formatSummary(s), [`  ignored drift: ${QUEUE} (declared in edge/workers: consumers, producers, producers_total_count)`]);
});

test("security: given a queue with a producer or consumer the repo doesn't declare, it is drift", () => {
  const other = "someone-elses-worker";
  for (const [why, after] of [
    ["another producer", bound({ producers: [{ type: "worker", script: "polyphony-motif-fugue-staging" }, { type: "worker", script: other }], producers_total_count: 2 })],
    ["a producer that isn't a Worker", bound({ producers: [{ type: "r2_bucket", bucket_name: "b" }] })],
    ["a consumer", bound({ consumers: [{ type: "worker", script: other }], consumers_total_count: 1 })],
    ["a pull consumer", bound({ consumers: [{ type: "http_pull" }], consumers_total_count: 1 })],
    ["a count with more than the list shows", bound({ consumers_total_count: 1 })],
    ["a queue no config names", bound({ queue_name: "polyphony-other-staging" })],
  ]) {
    const s = queuePlan(after);
    assert.equal(s.drift.length, 1, why);
    assert.ok(!formatSummary(s).join("\n").includes(other), "no value is printed");
  }
});

test("security: given a declared producer beside a setting changed by hand, or no declarations to judge by, the queue is drift", () => {
  assert.equal(queuePlan(bound({ settings: { delivery_paused: true } })).drift.length, 1);
  assert.equal(summarizePlan({ resource_drift: [driftOf(QUEUE, "cloudflare_queue", queueState(), bound())] }).drift.length, 1);
});

test("security: given a queue losing the producer the repo declares, it is drift", () => {
  assert.equal(queuePlan(queueState({ producers: [] }), bound()).drift.length, 1);
});

test("given this repository's Worker configs, each queue's producers and consumers are read per environment", () => {
  const use = declaredQueueUse(ROOT);
  assert.deepEqual(use["polyphony-fugue-staging"], { producers: ["polyphony-motif-fugue-staging"], consumers: [] });
  assert.deepEqual(use["polyphony-fugue-production"], { producers: ["polyphony-motif-fugue-production"], consumers: [] });
});

// FU-912, FU-612: production and shared change only after the Owner's
// approval, so main may be ahead of them. That is a deploy waiting, not drift.
const held = { prior_state: { values: { root_module: { child_modules: [{ resources: [{ mode: "managed", address: "a.b" }] }] } } } };
const create = (address) => ({ address, mode: "managed", change: { actions: ["create"], before: null, after: {} } });

test("given a root behind the approval with changes merged but not deployed, the drift check passes and names them as waiting", () => {
  const r = run({ ...held, resource_changes: [create("a.new")], output_changes: { storage: { actions: ["update"] } } }, "--tofu-exit", "2", "--drift", "--behind-approval");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /create: a\.new/);
  assert.match(r.out, /no drift: .*2 planned change\(s\) not applied: a\.new, output\.storage/);
  assert.ok(!/account matches the repo/.test(r.out), r.out);
});

test("security: given a resource changed or deleted by hand behind the approval, the drift check fails naming it, even beside waiting changes", () => {
  const gone = { address: "a.gone", mode: "managed", change: { actions: ["delete"], before: { x: 1 }, after: null } };
  const edited = { address: "a.edited", mode: "managed", change: { actions: ["update"], before: { on: true }, after: { on: false } } };
  for (const d of [gone, edited]) {
    const r = run({ ...held, resource_changes: [create("a.new"), create(d.address)], resource_drift: [d] }, "--tofu-exit", "2", "--drift", "--behind-approval");
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`drift: .*${d.address.replace(".", "\\.")}`));
  }
});

test("security: given a root behind the approval whose state holds nothing, every planned change still fails, since a lost state looks the same", () => {
  for (const prior of [{}, { prior_state: { values: { root_module: { resources: [{ mode: "data", address: "data.a.b" }] } } } }]) {
    const r = run({ ...prior, resource_changes: [create("a.new")] }, "--tofu-exit", "2", "--drift", "--behind-approval");
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /state holds no resource/);
  }
});

test("security: given a waiting change on staging, or changes the summary can't name behind the approval, the drift check still fails", () => {
  assert.equal(run({ ...held, resource_changes: [create("a.new")] }, "--tofu-exit", "2", "--drift").code, 1);
  assert.equal(run({ ...held }, "--tofu-exit", "2", "--drift", "--behind-approval").code, 1);
});

// OpenTofu lists a data source's change nowhere but in the outputs it feeds,
// so an output that reads the account must not pass as a waiting merge.
test("security: given an output that reads the account changed, behind the approval the drift check fails naming it, alone and beside waiting changes", () => {
  const config = { configuration: { root_module: { outputs: { zone_facts: {}, storage: {}, brand_new: {} } } } };
  for (const name of ["zone_facts", "zone_id", "brand_new"]) for (const action of ["update", "create", "delete"]) {
    const output_changes = { [name]: { actions: [action] }, storage: { actions: ["update"] } };
    if (name === "zone_id") config.configuration.root_module.outputs.zone_id = {};
    for (const resource_changes of [[], [create("a.new")]]) {
      const r = run({ ...held, ...config, resource_changes, output_changes }, "--tofu-exit", "2", "--drift", "--behind-approval");
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, new RegExp(`^drift: .*output\\.${name}$`, "m"));
    }
  }
});

test("given an output removed from the code, it waits like any merge; with no configuration to tell, it fails", () => {
  const plan = { ...held, output_changes: { old_keys: { actions: ["delete"] } } };
  const args = ["--tofu-exit", "2", "--drift", "--behind-approval"];
  assert.equal(run({ ...plan, configuration: { root_module: { outputs: {} } } }, ...args).code, 0);
  assert.equal(run(plan, ...args).code, 1);
});

test("security: given the roots behind the approval, only the zone facts read the account, and nothing that may wait uses them", () => {
  const read = (p) => readFileSync(join(ROOT, p), "utf8");
  for (const root of ["production", "shared"]) {
    const text = readdirSync(join(ROOT, "infra/roots", root)).filter((f) => f.endsWith(".tf")).map((f) => read(`infra/roots/${root}/${f}`)).join("\n");
    assert.doesNotMatch(text, /^\s*data\s+"/m, `${root} reads no data source of its own`);
    const modules = [...text.matchAll(/source\s*=\s*"\.\.\/\.\.\/modules\/([a-z-]+)"/g)].map((m) => m[1]);
    const reading = modules.filter((m) => /^\s*data\s+"/m.test(read(`infra/modules/${m}/main.tf`)));
    assert.deepEqual(reading, root === "production" ? ["zone-facts"] : [], `${root}: a module that reads the account needs a decision here`);
    const users = text.split(/^(?=(?:output|module|resource|locals|variable)\b)/m).filter((b) => /module\.zone_facts\b/.test(b)).map((b) => /^output "(\w+)"/.exec(b)?.[1]);
    for (const u of users) assert.ok(u && !WAITING_OUTPUTS.includes(u), `${u} reads the account`);
  }
});

test("security: given a declared consumer already on the queue whose settings changed, it is drift", () => {
  const use = { "polyphony-fugue-staging": { producers: [], consumers: ["w"] } };
  const at = (max_retries) => queueState({ consumers: [{ type: "worker", script_name: "w", settings: { max_retries } }], consumers_total_count: 1 });
  const s = (before, after) => summarizePlan({ resource_drift: [driftOf(QUEUE, "cloudflare_queue", before, after)] }, { queueUse: use });
  assert.equal(s(queueState(), at(3)).drift.length, 0);
  assert.equal(s(at(3), at(9)).drift.length, 1);
});
