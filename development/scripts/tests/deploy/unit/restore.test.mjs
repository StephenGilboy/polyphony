// OPS-0005 PR 6b: a Worker that is gone gets the keys its data was written
// with back from the copy, and a run that stops anywhere is finished by the
// next one. Each case goes through deployWorkers (losses-world.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createPublicKey } from "node:crypto";
import { DECLARATIONS } from "../../../backup/lib/copies.mjs";
import { bindsOtherStores, deployWorkers } from "../../../deploy/lib/workers.mjs";
import { KV_SETTLES_MS } from "../../../backup/lib/losses.mjs";
import { newIdentity, recipientEntry } from "../../../backup/lib/recovery-keys.mjs";
import { MARKER_KEY, MARKER_TABLE } from "../../../backup/lib/marker.mjs";
import { newMarker, openersOf, parseMarker } from "../../../backup/lib/restore.mjs";
import { SCHEMA_SQL, isCopied, partPath, planDump, setIdAt } from "../../../../../edge/packages/backup/src/index.ts";
import { COMPONENTS, DAY, ENV, FULL, FUGUE, KEY, NIGHT, OLD, PEPPER, RECIPIENT, SHA, TEXTS, emptied, remade, sealKeys, signingKey, stored, world } from "./losses-world.mjs";

const SEALING = ["fermata", "motif-fugue", "motif-tonic"];
const LAST = setIdAt(NIGHT);
/** Healthy, copied for two nights, and then `component`'s Worker is gone. */
async function lost(component) {
  const w = world();
  await w.nights(1, 0);
  w.loseWorker(component);
  return w;
}
/** The Worker is there, tagged, with every old key, and nothing is left of the restore. */
function isBack(w, component) {
  for (const [n, v] of Object.entries(OLD[component])) assert.equal(w.held.get(component)[n], v, `${component}.${n}`);
  assert.equal(w.tags.get(component), SHA);
  assert.equal(w.marker(component), null);
}

test("given a Worker that is gone while its data is there, then the new one gets the old keys from the newest copy before it carries the commit's tag, and what isn't in the copy is made as ever", async () => {
  for (const component of SEALING) {
    const w = await lost(component);
    const lines = await w.passes();
    isBack(w, component);
    assert.match(lines, new RegExp(`^${component}: its Worker is gone while its data is there; the new one gets its old keys back, from the copy of 2026-12-27 08:41 UTC \\(20261227T084136Z\\)$`, "m"));
    assert.match(lines, new RegExp(`^${component}: deployed ${SHA.slice(0, 12)}; given back ${Object.keys(OLD[component]).join(", ")}; generated `, "m"));
    assert.match(w.seen.writes[0], component === "motif-tonic" ? /^kv put restore-marker$/ : /^d1 CREATE TABLE restore_marker$/, "the marker is written before anything else");
    assert.match(w.seen.writes.at(w.seen.writes.findLastIndex((x) => x.startsWith(`${component} deploy`)) + 1), /restore.marker/, "and comes off after the tagged deploy");
  }
});

test("given Tonic's or Fugue's signing key given back, then the public half beside it is worked out from it, with the key id its data names", async () => {
  for (const [component, name, publicName] of [["motif-tonic", "TONIC_SIGNING_KEY", "PUBLISH_VERIFYING_KEYS"], ["motif-fugue", "FUGUE_INDEX_SIGNING_KEY", "FUGUE_INDEX_VERIFYING_KEYS"]]) {
    const w = await lost(component);
    await w.passes();
    const old = JSON.parse(OLD[component][name]);
    const { x } = createPublicKey({ key: old, format: "jwk" }).export({ format: "jwk" });
    assert.deepEqual(JSON.parse(w.held.get(component)[publicName]), { keys: [{ kty: "OKP", crv: "Ed25519", kid: old.kid, x }] });
  }
});

test("given a restore that stops before any one of its changes, when the deploy runs again, then it ends the same: the old keys, no key made in their place, no marker", async () => {
  for (const component of SEALING) {
    const whole = await lost(component);
    await whole.passes();
    const count = whole.seen.writes.length;
    assert.ok(count > 8);
    for (let n = 0; n < count; n += 1) {
      const w = await lost(component);
      w.stopBefore = n;
      await assert.rejects(w.deploy(), /the run stopped here/);
      const now = w.held.get(component);
      for (const [k, v] of Object.entries(OLD[component])) assert.ok(now[k] === undefined || now[k] === v, `${component}: ${k} was made anew, stopped before ${n}`);
      if (w.workers.has(`polyphony-${component}-production`) && now[Object.keys(OLD[component])[0]] === undefined) assert.equal(w.marker(component)?.set, LAST, "a Worker without its keys has a marker beside it");
      w.stopBefore = Infinity;
      await w.deploy();
      isBack(w, component);
    }
  }
});

test("given a run that stopped just before the marker came off, when a row was written since, then the next run keeps the row and follows the copy the marker names, not a newer one", async () => {
  const w = await lost("fermata");
  const all = await lost("fermata");
  await all.passes();
  w.stopBefore = all.seen.writes.indexOf("d1 DROP TABLE restore_marker");
  await assert.rejects(w.deploy(), /the run stopped here/);
  w.d1.get("fermata-1").exec(`INSERT INTO audit_log (event, subject_id) VALUES ('granted', '${"t".repeat(43)}')`);
  await w.copy("fermata", -1, FULL.fermata, { keys: await sealKeys({ ...OLD.fermata, OWNER_TOTP_KEY: "another" }) });
  w.stopBefore = Infinity;
  const lines = (await w.deploy()).lines.join("\n");
  assert.match(lines, /^fermata: goes on with the restore from the copy of 2026-12-27 08:41 UTC \(20261227T084136Z\); its Worker's keys come from that copy too$/m);
  isBack(w, "fermata");
  assert.equal(w.d1.get("fermata-1").prepare("SELECT count(*) AS n FROM audit_log").get().n, 2);
});

test("given Tonic's Worker without its key yet, or gone, when its KV first answers that there is no marker, then it is asked again after 65 seconds and the restore goes on", async () => {
  const w = await lost("motif-tonic");
  w.stopBefore = 1;
  await assert.rejects(w.deploy(), /the run stopped here/);
  const all = await lost("motif-tonic");
  await all.passes();
  for (const stopBefore of [1, all.seen.writes.findIndex((x) => x === "motif-tonic secret bulk")]) {
    const t = await lost("motif-tonic");
    t.stopBefore = stopBefore;
    await assert.rejects(t.deploy(), /the run stopped here/);
    t.stopBefore = Infinity;
    t.answers = [null];
    t.seen.waits = [];
    await t.deploy();
    assert.deepEqual(t.seen.waits, [KV_SETTLES_MS]);
    isBack(t, "motif-tonic");
  }
});

test("given Tonic's old Worker still bound to another KV, then \"no marker\" is asked twice, and a marker found then is followed", async () => {
  const w = world();
  await w.nights(1, 0);
  w.bound.set("motif-tonic", [{ type: "kv_namespace", name: "PROFILE", resource: "tonic-0" }]);
  w.answers = [null];
  await w.api.kvPut("tonic-1", MARKER_KEY, JSON.stringify(newMarker(LAST, [{ store: "profile", kind: "kv", resource: "tonic-1", workerBound: false }])));
  assert.match(await w.passes(), /^motif-tonic: goes on with the restore from the copy of 2026-12-27 08:41 UTC \(20261227T084136Z\); its Worker's keys come from that copy too$/m);
  assert.deepEqual(w.seen.waits, [KV_SETTLES_MS]);
  assert.ok(w.seen.writes.includes("kv empty tonic-1"), "what an unfinished load left is emptied");
  isBack(w, "motif-tonic");
});

test("given Tonic's marker read as loading beside a Worker bound to its KV, then that is an old answer: the run goes on and empties nothing", async () => {
  const w = world();
  await w.nights(1, 0);
  await w.api.kvPut("tonic-1", MARKER_KEY, JSON.stringify(newMarker(LAST, [{ store: "profile", kind: "kv", resource: "tonic-1", workerBound: false }])));
  await w.deploy();
  isBack(w, "motif-tonic");
  assert.deepEqual([...w.kv.get("tonic-1").keys()], ["profile/current", "profile/v/1"]);
});

test("security: given a KV that a deployed Worker is bound to, then no load of it can start, so loading beside a bound Worker always means loaded", () => {
  const profile = { store: "profile", kind: "kv", resource: "tonic-1" };
  assert.throws(() => newMarker(LAST, [{ ...profile, workerBound: true }]), /profile: a Worker is already bound to it, so nothing is loaded into it/);
  assert.equal(newMarker(LAST, [{ ...profile, workerBound: false }]).stage, "loading");
  assert.deepEqual(newMarker(LAST), { v: 1, set: LAST, stage: "loaded", stores: [] });
  // A bucket is bound by its name, and its old Worker may be there.
  assert.equal(newMarker(LAST, [{ store: "posts", kind: "r2", resource: FUGUE, createdAt: 5, workerBound: true }]).stores[0].createdAt, 5);
});

test("given the same commit deployed again, when a component has a marker or its Worker is bound to another store, then it is deployed, and otherwise skipped", async () => {
  const calls = [];
  const run = (over) => deployWorkers({ components: ["overture"], env: ENV, sha: SHA, guard: (_, args) => (calls.push(args[0]), { status: 0, stdout: "[]" }), api: { liveTag: async () => SHA, d1Batch: async () => {} }, manifest: { workers: {} }, ...over });
  assert.deepEqual((await run({ bindsElsewhere: async () => false })).skipped, ["overture"]);
  assert.deepEqual((await run({ bindsElsewhere: async () => true })).deployed, ["overture"]);
  const restores = [{ component: "overture", marker: null, at: { kind: "d1", resource: "x" }, secrets: {} }];
  assert.deepEqual((await run({ checkLosses: async () => ({ lines: [], problems: [], restores }) })).deployed, ["overture"]);
  assert.deepEqual(calls.filter((c) => c === "deploy").length, 2);
});

test("security: given a component with a restore marker, then its nightly copy fails, for all four", () => {
  for (const d of DECLARATIONS) {
    const [first] = d.stores;
    if (first.kind === "kv") assert.throws(() => isCopied(first, MARKER_KEY), /undeclared key/);
    else {
      const db = new DatabaseSync(":memory:");
      db.exec(`CREATE TABLE ${MARKER_TABLE} AS SELECT 'x' AS marker`);
      assert.throws(() => planDump(first, db.prepare(SCHEMA_SQL).all(), []), new RegExp(MARKER_TABLE));
    }
  }
});

test("given the newest copy can't be opened, lacks a key or is sealed to another, then an older one gives the keys; with none, the deploy stops with the reasons", async () => {
  const stranger = recipientEntry("github", newIdentity());
  for (const over of [{ keys: new TextEncoder().encode("not sealed at all") }, { keys: await sealKeys({ OWNER_TOTP_KEY: "x" }) }, { sealedTo: [stranger.id] }]) {
    const w = world();
    await w.nights(1);
    await w.copy("fermata", 0, FULL.fermata, over);
    w.loseWorker("fermata");
    assert.match(await w.passes(), /its old keys back, from the copy of 2026-12-26 08:41 UTC \(20261226T084136Z\)/);
    isBack(w, "fermata");
    const none = world();
    await none.copy("fermata", 0, FULL.fermata, over);
    none.loseWorker("fermata");
    assert.match(await none.stops(), /fermata's Worker is gone while its data is there, .* No copy that can be restored has the old ones: 2026-12-27 08:41: /);
  }
});

test("security: given a part swapped for one of the same size after it was signed, then its keys are never used", async () => {
  const w = await lost("fermata");
  const forged = await sealKeys({ ...OLD.fermata, OWNER_TOTP_KEY: "bad-totp-key" });
  for (const n of [0, 1]) w.files.set(partPath(setIdAt(NIGHT - n * DAY), "fermata", 3, "secrets"), forged);
  assert.match(await w.stops(), /its keys were altered/);
});

test("given a job whose recovery key is missing, damaged or another one, then a healthy environment deploys, and one with a Worker gone stops", async () => {
  for (const recoveryKey of ["", "AGE-SECRET-KEY-PQ-1NOTAKEY", KEY, stored(KEY).slice(0, -1), stored(newIdentity())]) {
    const openers = openersOf({ recoveryKey, recipients: JSON.stringify([recipientEntry("owner", newIdentity()), RECIPIENT]) });
    const w = world();
    await w.nights(1, 0);
    w.openers = openers;
    await w.passes();
    const gone = await lost("motif-tonic");
    gone.openers = openers;
    assert.match(await gone.stops(), /it is sealed to no recovery key this job may use/);
  }
});

test("given GitHub's recovery key was replaced since the copy, then the older one it still accepts opens it", async () => {
  const w = await lost("motif-tonic");
  w.openers = openersOf({ recoveryKey: stored(newIdentity(), [newIdentity(), KEY]) });
  await w.passes();
  isBack(w, "motif-tonic");
});

test("security: given a job that may not hold the recovery key, then it names the copy, opens nothing and writes nothing", async () => {
  const owner = recipientEntry("owner", newIdentity());
  const openers = openersOf({ recipients: JSON.stringify([owner, RECIPIENT]) });
  assert.deepEqual(openers, { ids: [RECIPIENT.id] });
  const w = await lost("fermata");
  w.openers = openers;
  const { lines, problems, restores } = await w.losses();
  assert.deepEqual(problems, []);
  assert.match(lines.join("\n"), /the new one gets its old keys back/);
  assert.deepEqual(restores.map((r) => r.secrets), [{}]);
  assert.deepEqual(w.seen.writes, []);
});

test("given a store that can't be loaded lost together with a Worker, then the deploy stops for the store, and writes no marker for either", async () => {
  const w = await lost("fermata");
  w.database("fermata", "fermata-2", null);
  w.newKv("clients", "clients-2");
  assert.match(await w.stops(), /d1 store is lost: /);
  const both = await lost("motif-tonic");
  both.database("fermata", "fermata-2", null);
  await both.stops();
  assert.deepEqual((await both.losses()).restores, []);
  assert.equal(both.marker("motif-tonic"), null, "another component's loss holds this one back too");
});

test("given data in another store than the one the copy was made of, then its keys may be the wrong ones, and the deploy stops", async () => {
  const w = await lost("motif-fugue");
  remade(w, TEXTS.posts);
  assert.match(await w.stops(), /is of another posts store than the one it has now/);
  const always = await lost("motif-fugue");
  emptied(always);
  await always.passes();
});

test("security: given a marker that doesn't fit, then it isn't followed: a copy that is gone or unsigned, another store, or text nobody wrote", async () => {
  const mark = async (marker, change = () => {}) => {
    const w = world();
    await w.nights(1, 0);
    w.d1.get("fermata-1").exec("CREATE TABLE restore_marker (marker)");
    w.d1.get("fermata-1").prepare("INSERT INTO restore_marker VALUES (?)").run(marker);
    change(w);
    return w.stops();
  };
  assert.match(await mark(JSON.stringify(newMarker(setIdAt(NIGHT - 9 * DAY)))), /which can't be used: it is gone/);
  assert.match(await mark(JSON.stringify(newMarker(LAST)), (w) => w.files.set(`sets/${LAST}/fermata/index.json`, new TextEncoder().encode("{}"))), /which can't be used: /);
  assert.match(await mark(JSON.stringify({ ...newMarker(LAST), stores: [{ store: "d1", resource: "fermata-0" }] })), /names another d1 store/);
  assert.match(await mark(JSON.stringify(newMarker(LAST, [{ store: "d1", kind: "d1", resource: "fermata-1", workerBound: true }]))), /says its data was being loaded, which no deploy does before OPS-0005's PR 7/);
  for (const text of ["", "null", "{}", JSON.stringify({ ...newMarker(LAST), stage: "done" }), JSON.stringify({ ...newMarker(LAST), set: "../x" })]) {
    assert.match(await mark(text), /its restore marker can't be read/);
    assert.throws(() => parseMarker(text));
  }
});

test("given a held Worker with a restore under way, then its marker stays for the run that deploys it", async () => {
  const w = await lost("motif-fugue");
  w.stopBefore = 1;
  await assert.rejects(w.deploy());
  w.stopBefore = Infinity;
  w.components = COMPONENTS.filter((c) => c !== "motif-fugue");
  w.prepared = ["motif-fugue"];
  await w.deploy();
  assert.equal(w.marker("motif-fugue")?.set, LAST);
  assert.deepEqual((await w.losses()).restores, [], "its keys aren't handed to a run that won't use them");
  w.components = COMPONENTS;
  w.prepared = [];
  await w.deploy();
  isBack(w, "motif-fugue");
});

test("given a Worker that is there without its key, and no marker, then the key is made new, so one deleted on purpose never comes back", async () => {
  const w = world();
  await w.nights(1, 0);
  delete w.held.get("motif-tonic").TONIC_SIGNING_KEY;
  delete w.held.get("motif-tonic").PUBLISH_VERIFYING_KEYS;
  await w.passes();
  assert.notEqual(w.held.get("motif-tonic").TONIC_SIGNING_KEY, OLD["motif-tonic"].TONIC_SIGNING_KEY);
  assert.deepEqual(w.seen.waits, [KV_SETTLES_MS], "and no marker is asked for twice first");
});

test("security: given a copy whose pepper isn't the environment's, or whose key isn't a pair, then no Worker is deployed with it and nothing quotes it", async () => {
  const other = Buffer.alloc(32, 7).toString("base64url");
  const mixed = JSON.stringify({ ...JSON.parse(signingKey("k")), x: JSON.parse(signingKey("k")).x });
  for (const [component, keys, said] of [["fermata", { ...OLD.fermata, SUBJECT_PEPPER: other }, /SUBJECT_PEPPER: the copy's isn't this environment's/], ["motif-tonic", { TONIC_SIGNING_KEY: mixed }, /the copy's motif-tonic.TONIC_SIGNING_KEY isn't a key pair/], ["motif-tonic", { TONIC_SIGNING_KEY: "words" }, /isn't a key pair/]]) {
    const w = world();
    await w.copy(component, 0, FULL[component], { keys: await sealKeys(keys) });
    w.loseWorker(component);
    await assert.rejects(w.deploy(), (e) => {
      assert.match(e.message, said);
      for (const v of Object.values(keys)) assert.ok(!e.message.includes(v));
      return true;
    });
    assert.ok(!w.seen.writes.some((x) => / deploy|secret/.test(x)));
  }
});

test("security: given keys given back, then no line, command or marker holds one, and each is masked before a Worker is deployed", async () => {
  for (const component of SEALING) {
    const w = await lost(component);
    const lines = await w.passes();
    const { restores } = await (await lost(component)).losses();
    const shown = [lines, ...w.seen.calls, ...w.seen.writes, JSON.stringify(restores.map((r) => r.marker))].join("\n");
    for (const v of [...Object.values(OLD[component]), KEY, PEPPER]) assert.ok(!shown.includes(v));
    for (const v of Object.values(OLD[component])) assert.ok(w.seen.masked.has(v) && (!v.startsWith("{") || w.seen.masked.has(JSON.parse(v).d)), component);
  }
});

test("given a Worker's live bindings, then it is bound to other stores when any one in its config has another id, name or none", () => {
  const config = { d1_databases: [{ binding: "DB", database_id: "d" }], kv_namespaces: [{ binding: "KV", id: "k" }], r2_buckets: [{ binding: "R2", bucket_name: "r" }] };
  const live = [{ type: "d1", name: "DB", resource: "d" }, { type: "kv_namespace", name: "KV", resource: "k" }, { type: "r2_bucket", name: "R2", resource: "r" }, { type: "secret_text", name: "S" }];
  assert.equal(bindsOtherStores(config, live), false);
  assert.equal(bindsOtherStores({}, live), false);
  for (const i of [0, 1, 2]) {
    assert.equal(bindsOtherStores(config, live.with(i, { ...live[i], resource: "old" })), true);
    assert.equal(bindsOtherStores(config, live.toSpliced(i, 1)), true);
  }
  assert.equal(bindsOtherStores(config, null), true);
});

test("given a store that holds nothing but its restore marker, then it is still empty", async () => {
  const w = world();
  await w.nights(1, 0);
  w.database("motif-fugue", "fugue-1", null);
  w.kv.get("tonic-1").clear();
  const marker = newMarker(LAST);
  await w.api.d1Batch("fugue-1", [["CREATE TABLE restore_marker AS SELECT ? AS marker", [JSON.stringify(marker)]]]);
  await w.api.kvPut("tonic-1", MARKER_KEY, JSON.stringify(marker));
  const said = (await w.losses()).lines.join("\n");
  assert.match(said, /^motif-fugue: its d1 store is empty and is the one its copies name/m);
  assert.match(said, /^motif-tonic: its profile store is empty and is the one its copies name/m);
});
