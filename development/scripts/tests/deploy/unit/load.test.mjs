// OPS-0005 PR 6c: a store that was lost gets its data back from the copy, and
// a run that stops anywhere is finished by the next one. Each case goes
// through deployWorkers (losses-world.mjs), with parts that are really sealed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLoadable, comparable, loadStores } from "../../../backup/lib/load.mjs";
import { newIdentity, recipientEntry } from "../../../backup/lib/recovery-keys.mjs";
import { openersOf } from "../../../backup/lib/restore.mjs";
import { partPath, setIdAt } from "../../../../../edge/packages/backup/src/index.ts";
import { DAY, FUGUE, KEY, NIGHT, OLD, RECIPIENT, SHA, emptied, pageIndex, postIndex, remade, signingKey, stored, world } from "./losses-world.mjs";

const LAST = setIdAt(NIGHT);
const lose = {
  repertoire: (w) => w.database("motif-repertoire", "repertoire-2", null),
  fugueD1: (w) => w.database("motif-fugue", "fugue-2", null),
  posts: (w) => remade(w),
  tonic: (w) => w.newKv("motif-tonic", "tonic-2"),
  clients: (w) => w.newKv("clients", "clients-2"),
};
/** What each loss takes, and the stores that must hold it again. */
const LOSSES = [
  ["motif-repertoire", ["d1"], [lose.repertoire]],
  ["motif-fugue", ["d1", "posts"], [lose.fugueD1]],
  ["motif-fugue", ["d1", "posts"], [lose.posts]],
  ["motif-fugue", ["d1", "posts"], [lose.fugueD1, lose.posts]],
  ["motif-tonic", ["profile"], [lose.tonic]],
  ["fermata", ["d1", "clients"], [lose.clients]],
  ["motif-repertoire", ["d1"], [lose.repertoire, (w) => w.loseWorker("motif-repertoire")]],
  ["motif-fugue", ["d1", "posts"], [lose.fugueD1, lose.posts, (w) => w.loseWorker("motif-fugue")]],
  ["motif-tonic", ["profile"], [lose.tonic, (w) => w.loseWorker("motif-tonic")]],
  ["fermata", ["d1", "clients"], [lose.clients, (w) => w.loseWorker("fermata")]],
];
const now = async (w, component, stores) => {
  const out = [];
  for (const s of stores) out.push(comparable(await w.part(component, s), 0));
  return out;
};
/** Healthy, copied for two nights, and then these losses. `w.before` is what its stores held. */
async function after(...losses) {
  const w = world();
  await w.nights(1, 0);
  w.before = Object.fromEntries(await Promise.all([["fermata", "d1", "clients"], ["motif-fugue", "d1", "posts"], ["motif-repertoire", "d1"], ["motif-tonic", "profile"]].map(async ([c, ...stores]) => [c, await now(w, c, stores)])));
  for (const f of losses) f(w);
  return w;
}
const stopAt = async (w, n) => {
  w.stopBefore = n;
  await assert.rejects(w.deploy(), /the run stopped here/);
  w.stopBefore = Infinity;
};
/** Stops a run just before its first change that `matches`. */
const stopBefore = async (make, matches) => {
  const whole = await make();
  await whole.deploy();
  const n = whole.seen.writes.findIndex((x) => matches.test(x));
  assert.ok(n > 0, `${matches} is one of the changes`);
  const w = await make();
  await stopAt(w, n);
  return w;
};

test("given any store that can be loaded lost, alone or with its Worker, then the deploy puts back what the copy has, and the Worker is deployed with its old keys", async () => {
  for (const [component, stores, losses] of LOSSES) {
    const w = await after(...losses);
    const lines = await w.passes();
    assert.deepEqual(await now(w, component, stores), w.before[component], component);
    assert.match(lines, new RegExp(`^${component}: its \\w+ store is lost: a new, empty one is in its place; \\d+ (rows|keys|objects) come back from the copy of 2026-12-27 08:41 UTC \\(20261227T084136Z\\)`, "m"));
    // The last three losses with a Worker that seals keys: Fermata's database is still there, the others lost all.
    if (losses.length > 1 && losses.at(-1).toString().includes("loseWorker") && OLD[component]) assert.match(lines, component === "fermata" ? /fermata: its Worker is gone while its data is there; the new one gets its old keys/ : new RegExp(`${component}: its Worker is gone too; the new one gets its old keys`));
    assert.equal(w.marker(component), null);
    assert.equal(w.tags.get(component), SHA);
    for (const [k, v] of Object.entries(OLD[component] ?? {})) assert.equal(w.held.get(component)[k], v);
    // Nothing is left to do, so the next deploy finds a healthy environment.
    w.seen.copies = 0;
    assert.match(await w.passes(), /no store and no Worker with data was lost/);
    assert.equal(w.seen.copies, 0);
  }
});

test("given a restore that stops before any one of its changes, when the deploy runs again, then it ends the same, and no key is made in place of an old one", async () => {
  for (const [component, stores, losses] of LOSSES) {
    const whole = await after(...losses);
    await whole.passes();
    for (let n = 0; n < whole.seen.writes.length; n += 1) {
      const w = await after(...losses);
      await stopAt(w, n);
      await w.deploy();
      const at = `${component}, stopped before ${n} (${whole.seen.writes[n]})`;
      assert.deepEqual(await now(w, component, stores), w.before[component], at);
      assert.equal(w.marker(component), null, at);
      for (const [k, v] of Object.entries(OLD[component] ?? {})) assert.equal(w.held.get(component)[k], v, at);
    }
  }
});

test("given a second run that stops too, before any one of its changes, then a third ends the same", async () => {
  for (const [component, stores, losses] of [LOSSES[0], LOSSES[2], LOSSES[4]]) {
    // Just before its data is said to be loaded, so that the second run empties and loads again.
    const again = () => stopBefore(() => after(...losses), component === "motif-tonic" ? /^kv load profile\/current/ : /^d1 UPDATE restore_marker/);
    const halfway = async () => {
      const w = await again();
      if (component !== "motif-tonic") return w;
      const kv = w.kv.get("tonic-2");
      kv.set("restore-marker", kv.get("restore-marker").replace('"loaded"', '"loading"'));
      return w;
    };
    const whole = await halfway();
    await whole.deploy();
    if (component === "motif-fugue") assert.ok(!whole.seen.writes.includes("r2 put posts/a"), "an object that is right isn't put again");
    for (let n = 0; n < whole.seen.writes.length; n += 1) {
      const w = await halfway();
      await stopAt(w, n);
      await w.deploy();
      assert.deepEqual([await now(w, component, stores), w.marker(component)], [w.before[component], null], `${component}, stopped before ${n} (${whole.seen.writes[n]})`);
    }
  }
});

test("given stores to load, then every marker is written before any load, the data before its marker says loaded, the pointers after it, and no Worker before all of that", async () => {
  const w = await after(lose.repertoire, lose.tonic, lose.posts);
  await w.passes();
  const at = (x) => {
    const n = w.seen.writes.findIndex((y) => y.includes(x));
    assert.ok(n >= 0, x);
    return n;
  };
  const loads = ["d1 CREATE TABLE lessons", "r2 put posts/a", "kv load profile/v/1"].map(at);
  const markers = w.seen.writes.flatMap((x, i) => (/^d1 CREATE TABLE restore_marker|^kv put restore-marker/.test(x) ? [i] : []));
  assert.ok(Math.max(...markers.slice(0, 3)) < Math.min(...loads));
  assert.ok(at("r2 put posts/a") < at("d1 UPDATE restore_marker") && at("d1 UPDATE restore_marker") < at("r2 put index/current"));
  assert.ok(at("kv load profile/v/1") < markers[3] && markers[3] < at("kv load profile/current"));
  assert.ok(Math.max(at("r2 put index/current"), at("kv load profile/current")) < w.seen.writes.findIndex((x) => / deploy| secret|migrations/.test(x)));
});

test("given a database of many rows, then it is loaded in several requests, and a stop between two of them starts it over", async () => {
  const make = async () => {
    const w = world();
    const add = w.d1.get("repertoire-1").prepare("INSERT INTO lessons (id, record, audience, state) VALUES (?, ?, 'public', 'published')");
    for (let i = 0; i < 450; i += 1) add.run(`many-${i}`, i === 7 ? "x".repeat(450_000) : "{}");
    await w.nights(0);
    lose.repertoire(w);
    return w;
  };
  const w = await make();
  await w.passes();
  const loads = w.seen.writes.filter((x) => /INSERT INTO/.test(x));
  assert.ok(loads.length >= 4, `${loads.length} requests`);
  const v = await make();
  await stopAt(v, w.seen.writes.indexOf(loads[1]) + 1);
  assert.equal(v.marker("motif-repertoire").stage, "loading");
  await v.passes();
  assert.equal(v.d1.get("repertoire-2").prepare("SELECT count(*) AS n FROM lessons").get().n, 451);
});

test("given a run that stopped just before the marker came off, when a row was written since, then the next run keeps it", async () => {
  const w = await stopBefore(() => after(lose.repertoire), /DROP TABLE restore_marker/);
  w.d1.get("repertoire-2").exec("INSERT INTO lessons (id, record, audience, state) VALUES ('since', '{}', 'public', 'published')");
  await w.passes();
  assert.equal(w.d1.get("repertoire-2").prepare("SELECT count(*) AS n FROM lessons").get().n, 2);
});

test("given Fugue's old Worker published a Post while its bucket was being restored, then the next run keeps the Post and its index", async () => {
  const w = await stopBefore(() => after(lose.posts), /^r2 put index\/current/);
  assert.equal(w.marker("motif-fugue").stage, "loaded");
  const { keys } = w.r2.get(FUGUE);
  keys.set("posts/b", "A new Post.").set("index/current", postIndex(5, "a", "b"));
  w.d1.get("fugue-1").exec("UPDATE index_state SET generation = 5");
  await w.passes();
  assert.deepEqual(Object.fromEntries(keys), { "posts/a": "The first Post.", "posts/b": "A new Post.", "index/current": postIndex(5, "a", "b") });
});

test("given only Posts in the copy, when the old Worker publishes a first Page before the load is finished, then both are served; and the same with Posts and Pages swapped", async () => {
  const cases = [
    { copied: { "index/current": postIndex(4, "a"), "posts/a": "A Post." }, first: { "pages/index/current": pageIndex(1, "p"), "pages/p": "A Page." }, table: "page_index_state", floors: [4, 0] },
    { copied: { "pages/index/current": pageIndex(4, "p"), "pages/p": "A Page." }, first: { "index/current": postIndex(1, "a"), "posts/a": "A Post." }, table: "index_state", floors: [0, 4] },
  ];
  for (const { copied, first, table, floors } of cases) {
    const w = await stopBefore(async () => {
      const v = world();
      remade(v, copied);
      v.d1.get("fugue-1").exec(`UPDATE index_state SET generation = ${floors[0]}; UPDATE page_index_state SET generation = ${floors[1]}`);
      await v.nights(0);
      lose.posts(v);
      v.r2.get(FUGUE).madeAt = NIGHT + DAY;
      return v;
    }, /^d1 UPDATE restore_marker/);
    assert.equal(w.marker("motif-fugue").stage, "loading");
    for (const [k, v] of Object.entries(first)) w.r2.get(FUGUE).keys.set(k, v);
    w.d1.get("fugue-1").exec(`UPDATE ${table} SET generation = 1`);
    await w.passes();
    assert.deepEqual(Object.fromEntries(w.r2.get(FUGUE).keys), { ...copied, ...first });
  }
});

test("given an object that a stopped run left with other bytes of the same length, then the next run puts it right", async () => {
  const w = await stopBefore(() => after(lose.posts), /^d1 UPDATE restore_marker/);
  w.r2.get(FUGUE).keys.set("posts/a", "x".repeat("The first Post.".length));
  await w.passes();
  assert.equal(w.r2.get(FUGUE).keys.get("posts/a"), "The first Post.");
});

test("given a bucket replaced again while it was being restored, then its marker isn't followed", async () => {
  const w = await stopBefore(() => after(lose.posts), /^d1 UPDATE restore_marker/);
  w.r2.get(FUGUE).madeAt += DAY;
  assert.match(await w.stops(), /motif-fugue: its restore marker names another posts store than the one it has now/);
});

test("given a Worker that is held while its storage is prepared, then nothing is loaded for it, and a load that is half-way stops the run", async () => {
  const hold = (w) => {
    w.components = w.components.filter((c) => c !== "motif-tonic");
    w.prepared = ["motif-tonic"];
  };
  const w = await after(lose.tonic, hold);
  assert.match(await w.stops(), /motif-tonic's profile store is lost: .* only a run that deploys its Worker loads it/);
  const v = await stopBefore(() => after(lose.tonic), /^kv load/);
  hold(v);
  assert.match(await v.stops(), /motif-tonic: a restore from .* stopped while its data was being loaded, and only a run that deploys its Worker goes on with it/);
});

test("security: given an empty KV that isn't the copy's and that a Worker is bound to already, then nothing is loaded into it", async () => {
  const w = await after(lose.tonic);
  w.bound.set("motif-tonic", [{ type: "kv_namespace", name: "PROFILE", resource: "tonic-2" }]);
  assert.match(await w.stops(), /motif-tonic's store can't be loaded: profile: a Worker is already bound to it/);
});

test("given Fugue's database lost beside a bucket that was emptied, then the database is loaded, and the bucket left alone", async () => {
  const w = await after((v) => emptied(v), lose.fugueD1);
  assert.match(await w.passes(), /motif-fugue: its d1 store is lost: [^]*its posts store is empty and is the one its copies name|its posts store is empty and is the one its copies name[^]*motif-fugue: its d1 store is lost/);
  assert.equal(w.r2.get(FUGUE).keys.size, 0);
});

test("given an object with a type, then it is put back with it; with anything else beside it, the copy isn't used", async () => {
  const lostWith = async (beside) => {
    const w = world();
    w.beside.set("posts/a", beside);
    await w.nights(0);
    w.beside.clear();
    lose.posts(w);
    return w;
  };
  const w = await lostWith({ http: { contentType: "text/markdown" } });
  await w.passes();
  assert.deepEqual(w.beside.get("posts/a"), { http: { contentType: "text/markdown" } });
  assert.match(await (await lostWith({ custom: { a: "b" } })).stops(), /No copy of it can be restored: .*its posts part has an object with metadata that can't be put back/);
});

test("given a database with a view, when its load is started over, then the view is made again", async () => {
  const w = await stopBefore(async () => {
    const v = world();
    v.d1.get("repertoire-1").exec("CREATE VIEW ids AS SELECT id FROM lessons");
    await v.nights(0);
    lose.repertoire(v);
    return v;
  }, /^d1 UPDATE restore_marker/);
  await w.passes();
  assert.equal(w.d1.get("repertoire-2").prepare("SELECT count(*) AS n FROM ids").get().n, 1);
});

test("given a KV with keys that expired since the copy, then they aren't put; and one that lists a key it can't give yet, or gives an old pointer, is asked again", async () => {
  const s = { store: "profile", kind: "kv", binding: "PROFILE", prefixes: ["profile/"], leftOut: {}, pointers: [{ key: "profile/current", targets: () => [] }] };
  const part = { v: 1, kind: "kv", store: "profile", entries: [{ key: "profile/a", value: "1" }, { key: "profile/current", value: "2" }, { key: "profile/old", value: "3", expiration: 5 }] };
  const kv = new Map();
  const waits = [];
  const old = { "profile/a": 1, "profile/current": 2 };
  const get = (k) => (kv.has(k) && (old[k] -= 1) >= 0 ? null : (kv.get(k) ?? null));
  const api = {
    kvList: async () => [...kv.keys()].map((name) => ({ name })),
    kvGet: async (_, k) => get(k),
    kvGetMany: async (_, keys) => new Map(keys.map((k) => [k, get(k)])),
    kvPut: async (_, k, v) => kv.set(k, v),
    kvPutMany: async (_, entries) => entries.forEach((e) => kv.set(e.key, e.value)),
  };
  await loadStores({ component: "motif-tonic", from: "a copy", api, wait: async (ms) => waits.push(ms), at: { kind: "kv", resource: "t" }, marker: { stage: "loading" }, again: false, stores: [{ s, resource: "t", part }] });
  assert.deepEqual([...kv.keys()].toSorted(), ["profile/a", "profile/current", "restore-marker"]);
  assert.deepEqual(waits, [10_000, 10_000, 10_000]);
});

test("given Tonic's KV that its Worker is bound to, when its marker still reads loading, then nothing in it is emptied, put back or waited for", async () => {
  const w = await stopBefore(() => after(lose.tonic), /^kv delete restore-marker/);
  const kv = w.kv.get("tonic-2");
  kv.set("restore-marker", kv.get("restore-marker").replace('"loaded"', '"loading"')).set("profile/current", '{"version":"2"}').set("profile/v/2", '{"name":"New"}');
  await w.passes();
  assert.deepEqual([...kv.keys()].toSorted(), ["profile/current", "profile/v/1", "profile/v/2"]);
  assert.equal(kv.get("profile/current"), '{"version":"2"}');
  assert.ok(!w.seen.writes.some((x) => /^kv (empty|load)/.test(x)));
});

test("given Repertoire's database lost, when the commit that is live is deployed again, then that is enough to bring it back", async () => {
  const w = world();
  await w.nights(0);
  w.tags.set("motif-repertoire", SHA);
  lose.repertoire(w);
  await w.passes();
  assert.deepEqual(w.bound.get("motif-repertoire"), [{ type: "d1", name: w.bound.get("motif-repertoire")[0].name, resource: "repertoire-2" }]);
});

test("given Fugue's bucket lost, when its database has seen a newer index than the copy's, then the deploy stops, since Fugue would serve nothing from it", async () => {
  const w = await after(lose.posts);
  w.d1.get("fugue-1").exec("UPDATE index_state SET generation = 5");
  assert.match(await w.stops(), /motif-fugue's posts store is lost, and can't be loaded from the copy of 2026-12-27 08:41 UTC \(20261227T084136Z\): the copy's index\/current is older than the newest one its database has seen, so motif-fugue would serve nothing from it\. .* one-component command \(OPS-0005's PR 8\)/);
  // With the database lost too, the copy's own floor counts, and it fits.
  lose.fugueD1(w);
  await w.passes();
});

test("given only Fugue's database lost, then what was published since the copy is still served, and the log names it; an index that is missing or older than the copy's floor stops the deploy", async () => {
  const w = await after(lose.fugueD1);
  w.r2.get(FUGUE).keys.set("index/current", postIndex(6, "a", "b"));
  assert.match(await w.passes(), /^motif-fugue: published after that copy, still served, and without its draft and history: slug-b$/m);
  assert.equal(w.r2.get(FUGUE).keys.get("index/current"), postIndex(6, "a", "b"));
  for (const [change, said] of [[(keys) => keys.delete("index/current"), /the index\/current is missing|the copy's index\/current is missing/], [(keys) => keys.set("index/current", postIndex(3, "a")), /the index\/current is older/]]) {
    const v = await after(lose.fugueD1);
    change(v.r2.get(FUGUE).keys);
    assert.match(await v.stops(), said);
  }
});

test("given GitHub's recovery key was replaced since the copy, then the older one it still accepts loads the lost stores, also after a stop, and a key that never sealed it loads nothing", async () => {
  const make = async () => {
    const w = await after(lose.fugueD1, lose.posts);
    w.openers = openersOf({ recoveryKey: stored(newIdentity(), [newIdentity(), KEY]) });
    return w;
  };
  for (const w of [await make(), await stopBefore(make, /^d1 UPDATE restore_marker/)]) {
    await w.passes();
    assert.deepEqual(await now(w, "motif-fugue", ["d1", "posts"]), w.before["motif-fugue"]);
  }
  const other = await after(lose.repertoire);
  other.openers = openersOf({ recoveryKey: stored(newIdentity()) });
  assert.match(await other.stops(), /it is sealed to no recovery key this job may use/);
});

test("security: given a job that may not hold the recovery key, when stores are lost, then it names what would come back, opens nothing and writes nothing", async () => {
  const w = await after(lose.repertoire, lose.tonic);
  w.openers = openersOf({ recipients: JSON.stringify([recipientEntry("owner", newIdentity()), RECIPIENT]) });
  for (const [component, order, store] of [["motif-repertoire", 0, "d1"], ["motif-tonic", 0, "profile"]]) {
    const path = partPath(LAST, component, order, store);
    w.files.set(path, new Uint8Array(w.files.get(path).length));
  }
  const { lines, problems, restores } = await w.losses();
  assert.deepEqual([problems, w.seen.writes, restores.map((r) => r.load)], [[], [], [undefined, undefined]]);
  assert.match(lines.join("\n"), /motif-repertoire: its d1 store is lost: .* 30 rows come back[^]*motif-tonic: its profile store is lost: .* 3 keys come back/);
});

test("security: given the newest copy's part was altered, then an older copy is loaded, and with none left the deploy stops before it writes anything", async () => {
  const w = await after(lose.repertoire);
  const spoil = (set) => w.files.set(partPath(set, "motif-repertoire", 0, "d1"), new Uint8Array(w.files.get(partPath(set, "motif-repertoire", 0, "d1")).length));
  spoil(LAST);
  assert.match((await w.losses()).lines.join("\n"), /come back from the copy of 2026-12-26 08:41 UTC \(20261226T084136Z\) \(newer ones passed over: 2026-12-27 08:41: its d1 part was altered\)/);
  spoil(setIdAt(NIGHT - DAY));
  assert.match(await w.stops(), /motif-repertoire's d1 store is lost: .* No copy of it can be restored: .*its d1 part was altered/);
});

test("given a store that doesn't hold what was put in it, then the run stops, the marker stays at loading, no Worker is deployed, and nothing it says quotes the data", async () => {
  for (const [component, loss, method] of [["motif-repertoire", lose.repertoire, "d1Reads"], ["motif-tonic", lose.tonic, "kvGetMany"], ["motif-fugue", lose.posts, "r2Objects"]]) {
    const w = await after(loss);
    const real = w.api[method];
    w.api[method] = async (...args) => {
      const found = await real(...args);
      return Array.isArray(found) ? found.map((rows) => rows.slice(1)) : new Map([...found].slice(1));
    };
    await assert.rejects(w.deploy(), (e) => {
      assert.match(e.message, new RegExp(`${component}: its restore from the copy of 2026-12-27 08:41 UTC \\(20261227T084136Z\\) stopped: .*run the deploy again to go on from the same copy`));
      assert.doesNotMatch(e.message, /profile\/|posts\/|Robin|first Post/);
      return true;
    });
    assert.equal(w.marker(component).stage, "loading");
    assert.equal(w.seen.waits.includes(10_000), component === "motif-tonic", "only KV gives old answers");
    assert.deepEqual(w.seen.writes.filter((x) => / deploy| secret/.test(x)), []);
    w.api[method] = real;
    await w.passes();
    assert.equal(w.marker(component), null);
  }
});

test("given a KV that goes on giving old answers for a while, then the run asks again until it agrees, for two minutes at most", async () => {
  const run = async (settledAfter) => {
    const w = await after(lose.tonic);
    const real = w.api.kvList;
    let asked = 0;
    w.api.kvList = async (id) => ((asked += 1) <= settledAfter ? [] : real(id));
    w.seen.waits = [];
    const result = await w.deploy().then(() => "done", (e) => e.message);
    return [result, w.seen.waits.filter((ms) => ms !== 65_000)];
  };
  assert.deepEqual(await run(3), ["done", [10_000, 10_000, 10_000]]);
  const [said, waits] = await run(Infinity);
  assert.match(said, /its profile store doesn't hold what the copy does/);
  assert.equal(waits.length, 12);
});

test("security: given a restore of a component whose Worker already has another private key, then the copy's pair takes its place, so the data can be used", async () => {
  for (const [component, name] of [["motif-tonic", "TONIC_SIGNING_KEY"], ["motif-fugue", "FUGUE_INDEX_SIGNING_KEY"]]) {
    const w = await stopBefore(() => after((v) => v.loseWorker(component)), new RegExp(`^${component} secret`));
    w.workers.add(`polyphony-${component}-production`);
    w.held.set(component, { [name]: signingKey("another") });
    await w.passes();
    assert.equal(w.held.get(component)[name], OLD[component][name], component);
  }
});

test("given Fermata's client registrations lost and no copy that can fill them, or emptied, then the deploy goes on and says so", async () => {
  const w = world();
  await w.copy("fermata", 0, { d1: 40, clients: 0, safety: 2 });
  lose.clients(w);
  assert.match(await w.passes(), /fermata: its clients store is new and empty, and the copy from 2026-12-27 08:41 UTC \(20261227T084136Z\) can't fill it: it has none/);
  const v = world();
  await v.nights(0);
  v.kv.get("clients-1").clear();
  await v.passes();
  assert.equal(v.seen.copies, 0, "a store that its Worker is bound to isn't looked at further");
});

test("given a part that couldn't be loaded whole, then it is refused before anything is written", () => {
  const table = (sql, rows) => ({ v: 1, kind: "d1", store: "d1", schema: [{ type: "table", name: "t", tbl: "t", sql }], tables: [{ name: "t", columns: ["a"], rows }], sequence: [] });
  const s = { store: "d1", kind: "d1", tables: ["t"], leftOut: {} };
  const linked = "CREATE TABLE t (a TEXT REFERENCES u (b))";
  assert.throws(() => checkLoadable(s, table(linked, [["x"]])), /has rows in t, which has a foreign key/);
  checkLoadable(s, table(linked, []));
  checkLoadable(s, table("CREATE TABLE t (a TEXT DEFAULT 'references' -- REFERENCES nothing\n)", [["x"]]));
  assert.throws(() => checkLoadable(s, table("CREATE TABLE t (a TEXT)", [["x", "y"]])));
  assert.throws(() => checkLoadable({ ...s, tables: [] }, table("CREATE TABLE t (a TEXT)", [["x"]])), /isn't declared any more: t/);
  const object = (over) => ({ v: 1, kind: "r2", store: "posts", entries: [{ key: "PRIVATE", value: "x", ...over }] });
  checkLoadable({ store: "posts", kind: "r2" }, object({ http: { contentType: "text/markdown" } }));
  for (const over of [{ custom: { a: "b" } }, { http: { cacheControl: "no-store" } }]) assert.throws(() => checkLoadable({ store: "posts", kind: "r2" }, object(over)), (e) => /metadata that can't be put back/.test(e.message) && !/PRIVATE/.test(e.message));
});

test("given a bucket that was emptied, not lost, then nothing is loaded into it", async () => {
  const w = await after((v) => emptied(v));
  await w.passes();
  assert.equal(w.r2.get(FUGUE).keys.size, 0);
});
