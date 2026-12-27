// OPS-0005 PR 6a: a deploy never starts again empty after a loss. Each case
// goes through deployWorkers, with real declarations, migrations, keys and
// signed copies, and a stand-in for what Cloudflare holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { deployWorkers, readConfigs } from "../../../deploy/lib/workers.mjs";
import { readManifest } from "../../../deploy/lib/generated.mjs";
import { componentSigningJwk, newIdentity, publicHalves, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";
import { DECLARATIONS } from "../../../backup/lib/copies.mjs";
import { KV_SETTLES_MS, findLosses } from "../../../backup/lib/losses.mjs";
import { indexPath, parseSigner, partPath, setIdAt, setTime, sha256, signIndex } from "../../../../../edge/packages/backup/src/index.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const ENV = "production";
const DAY = 86_400;
const NIGHT = Date.UTC(2026, 11, 27, 8, 41) / 1000;
const COMPONENTS = DECLARATIONS.map((d) => d.component);
const ROOT = signingRootOf(ENV, newIdentity());
const VERIFYING = JSON.stringify({ current: publicHalves(ENV, ROOT), accepted: [] });
const FERMATA = "polyphony-fermata-production";
const FUGUE = "polyphony-fugue-production";
const TONIC = "polyphony-tonic-production";
const REPERTOIRE = "polyphony-repertoire-production";
const MIGRATIONS = {
  fermata: ["0001_fermata_storage.sql"],
  "motif-fugue": ["0001_fugue.sql", "0005_fugue_pages.sql"],
  "motif-repertoire": ["0001_repertoire.sql"],
};
const configs = readConfigs(REPO, COMPONENTS);

/** An environment in good health, whose stores a test then loses. Ids are the stores' names with a number. */
function world() {
  const d1 = new Map();
  const kv = new Map([["tonic-1", new Set(["profile/current", "profile/v/1"])]]);
  const r2 = new Map([
    ["polyphony-fugue-production", { madeAt: NIGHT - 90 * DAY, keys: new Set(["index/current", "posts/a"]) }],
    ["polyphony-backup-production", { madeAt: NIGHT - 90 * DAY, keys: null }],
  ]);
  const ids = { fermata: "fermata-1", "motif-fugue": "fugue-1", "motif-repertoire": "repertoire-1", "motif-tonic": "tonic-1" };
  const workers = new Set(COMPONENTS.map((c) => `polyphony-${c}-production`));
  const files = new Map();
  const seen = { copies: 0, waits: [], calls: [] };
  const w = { d1, kv, r2, ids, workers, files, seen, roster: COMPONENTS, keys: VERIFYING };

  /** A component's database: null for none yet, or migrated and then given `rows`. */
  w.database = (component, id, rows, migrations = MIGRATIONS[component]) => {
    const db = new DatabaseSync(":memory:");
    if (rows !== null) for (const f of migrations) db.exec(readFileSync(join(REPO, `edge/workers/${component}/migrations`, f), "utf8"));
    if (rows) db.exec(rows);
    d1.set(id, db);
    ids[component] = id;
  };
  w.database("fermata", "fermata-1", `INSERT INTO audit_log (event, subject_id) VALUES ('granted', '${"s".repeat(43)}')`);
  w.database("motif-fugue", "fugue-1", "UPDATE index_state SET generation = 4");
  w.database("motif-repertoire", "repertoire-1", "");

  /** A signed copy of a component as it stood `nights` ago: `counts` by store. */
  w.copy = async (component, nights, counts, { resources = {}, ...over } = {}) => {
    const set = setIdAt(NIGHT - nights * DAY);
    const names = { d1: ids[component], profile: ids[component], posts: "polyphony-fugue-production", clients: "clients-1", safety: "polyphony-fermata-production", ...resources };
    const parts = [];
    const d = DECLARATIONS.find((x) => x.component === component);
    for (const [i, [store, count]] of Object.entries(counts).entries()) {
      const bytes = new TextEncoder().encode(`sealed ${store} ${set}`);
      files.set(partPath(set, component, i, store), bytes);
      parts.push({ store, kind: d.stores.find((s) => s.store === store).kind, resource: names[store], count, bytes: bytes.length, sha256: await sha256(bytes) });
    }
    const index = { v: 1, environment: ENV, component, set, madeAt: setTime(set), commit: "c", sealedTo: ["owner-1"], startedEmpty: [], tooLarge: [], parts, ...over };
    files.set(indexPath(set, component), await signIndex(index, await parseSigner(JSON.stringify(componentSigningJwk(ENV, ROOT, component)))));
    return set;
  };
  /** The same good copies on each of these nights. */
  w.nights = async (...list) => {
    for (const n of list) for (const [c, counts] of Object.entries(FULL)) await w.copy(c, n, counts);
  };

  const under = (keys, prefix) => [...keys].filter((k) => k.startsWith(prefix));
  w.api = {
    liveTag: async (script) => (workers.has(script) ? "b".repeat(40) : null),
    workerMadeAt: async (script) => (workers.has(script) ? NIGHT - 90 * DAY : null),
    d1Name: async (id) => (d1.has(id) ? "a name" : null),
    d1Rows: async (id, sql) => {
      assert.match(sql, /^SELECT /);
      return d1.get(id).prepare(sql).all();
    },
    kvTitle: async (id) => (kv.has(id) ? "a title" : null),
    kvKeys: async (id, prefix) => under(kv.get(id), prefix),
    r2MadeAt: async (name) => r2.get(name)?.madeAt ?? null,
    r2Keys: async (name, prefix) => under(r2.get(name).keys, prefix),
    r2List: async (name) => {
      assert.ok(r2.has(name), "Cloudflare refuses to list a bucket that isn't there");
      seen.copies += 1;
      return new Map([...files].map(([k, v]) => [k, v.length]));
    },
    r2Get: async (_, key) => files.get(key) ?? null,
  };
  const configOf = (c) => {
    const level = configs[c].env[ENV];
    return {
      d1_databases: level.d1_databases?.map((b) => ({ ...b, database_id: ids[c] })),
      kv_namespaces: level.kv_namespaces?.map((b) => ({ ...b, id: ids[c] })),
      r2_buckets: level.r2_buckets,
    };
  };
  w.losses = () => findLosses({ environment: ENV, components: COMPONENTS, configOf, api: w.api, verifyingKeys: w.keys, roster: w.roster, wait: async (ms) => { seen.waits.push(ms); w.settle?.(); } });
  /** A whole deploy. Nothing but reads may happen before the check has passed. */
  w.deploy = async () => {
    const guard = (component, args) => {
      seen.calls.push([component, ...args.slice(0, 2)].join(" "));
      return { status: 0, stdout: "[]" };
    };
    return deployWorkers({ components: COMPONENTS, env: ENV, sha: "a".repeat(40), guard, api: w.api, manifest: readManifest({ workers: {} }), checkNames: async () => [], checkLosses: w.losses, configs });
  };
  w.passes = async () => {
    const { lines, deployed } = await w.deploy();
    assert.deepEqual(deployed, COMPONENTS.toSorted());
    return lines.join("\n");
  };
  w.stops = async () => {
    let said = null;
    await assert.rejects(w.deploy(), (e) => {
      said = e.message;
      return true;
    });
    assert.deepEqual(seen.calls, [], "nothing is migrated, deployed or given a key");
    assert.match(said, /^lost data \(OPS-0005\): nothing was migrated or deployed: .* See development\/runbooks\/restore\.md\.$/);
    return said;
  };
  return w;
}
const FULL = { fermata: { d1: 40, clients: 5, safety: 2 }, "motif-fugue": { d1: 20, posts: 3 }, "motif-repertoire": { d1: 30 }, "motif-tonic": { profile: 3 } };
const emptied = (w, bucket = FUGUE) => w.r2.get(bucket).keys.clear();
const remade = (w, keys = []) => w.r2.set(FUGUE, { madeAt: NIGHT + DAY / 2, keys: new Set(keys) });

test("given nothing was lost, then the deploy goes on without reading a copy or waiting, so a broken backup never holds up a release", async () => {
  const w = world();
  assert.match(await w.passes(), /no store and no Worker with data was lost \(4 components checked\)/);
  assert.deepEqual([w.seen.copies, w.seen.waits], [0, []]);
});

test("given a database that was lost and made again empty, then the deploy stops, names Cloudflare's undelete first, and the copy that has the data", async () => {
  for (const [component, id] of [["fermata", "fermata-2"], ["motif-fugue", "fugue-2"], ["motif-repertoire", "repertoire-2"]]) {
    const w = world();
    await w.nights(1, 0);
    w.database(component, id, null);
    assert.ok((await w.stops()).includes(`${component}'s d1 store is lost: a new, empty one is in its place. First try Cloudflare's undelete, which loses nothing and works for 7 days after the deletion. The copy from 2026-12-27 08:41 UTC has it.`));
  }
});

test("given a store that Cloudflare no longer has, as the production plan finds it before the apply, then it is lost", async () => {
  const w = world();
  await w.nights(0);
  w.d1.delete("repertoire-1");
  w.kv.delete("tonic-1");
  w.r2.delete(FUGUE);
  const { problems } = await w.losses();
  assert.deepEqual(problems.map((p) => p.replace(/\..*/, "")), ["motif-fugue's posts store is lost: it is gone", "motif-repertoire's d1 store is lost: it is gone", "motif-tonic's profile store is lost: it is gone"]);
  assert.deepEqual(w.seen.waits, [], "a namespace that isn't there needs no second look");
});

test("given a lost KV or bucket, then the deploy stops, and only a database is said to have an undelete", async () => {
  const w = world();
  await w.nights(1, 0);
  w.kv.set("tonic-2", new Set());
  w.ids["motif-tonic"] = "tonic-2";
  remade(w);
  const said = await w.stops();
  assert.match(said, /motif-fugue's posts store is lost: a new, empty one is in its place\. The copy from/);
  assert.match(said, /motif-tonic's profile store is lost: a new, empty one is in its place\. The copy from/);
  assert.doesNotMatch(said, /undelete/);
});

test("given a store lost and then copied each night while it was new and empty, then it is still lost, and the copy named is the one from before", async () => {
  const w = world();
  await w.nights(3, 2);
  w.database("motif-repertoire", "repertoire-2", null);
  await w.copy("motif-repertoire", 1, { d1: 0 });
  await w.copy("motif-repertoire", 0, { d1: 0 });
  assert.match(await w.stops(), /motif-repertoire's d1 store is lost: .* The copy from 2026-12-25 08:41 UTC has it\./);
});

test("given a KV that answers empty from an old list, then it is asked again after 65 seconds, and the deploy goes on", async () => {
  const w = world();
  w.kv.get("tonic-1").clear();
  w.settle = () => w.kv.get("tonic-1").add("profile/current");
  await w.passes();
  assert.deepEqual([w.seen.waits, KV_SETTLES_MS, w.seen.copies], [[65_000], 65_000, 0]);
});

test("given a store that was emptied, or was always empty, but is the one its copies name, then it is named, left alone and never stops a deploy", async () => {
  const w = world();
  await w.nights(1, 0);
  emptied(w);
  w.kv.get("tonic-1").clear();
  const lines = await w.passes();
  assert.match(lines, /motif-fugue: its posts store is empty and is the one its copies name, so it wasn't lost; left alone/);
  assert.match(lines, /motif-tonic: its profile store is empty and is the one its copies name/);
});

test("given an always-empty bucket, when no copy can be opened or each lacks a part, then the deploy still goes on", async () => {
  const w = world();
  w.database("motif-fugue", "fugue-1", "");
  emptied(w);
  const sets = [await w.copy("motif-fugue", 1, { d1: 4, posts: 0 }, { sealedTo: ["a key nobody has"] }), await w.copy("motif-fugue", 0, { d1: 4, posts: 0 }, { sealedTo: ["a key nobody has"] })];
  await w.passes();
  for (const set of sets) w.files.delete(partPath(set, "motif-fugue", 0, "d1"));
  assert.match(await w.passes(), /posts store is empty and is the one its copies name/);
});

test("given a lost store, when the newest copies lack a part, then it is still lost, and the copy named is one that can be restored", async () => {
  const w = world();
  await w.nights(2, 1, 0);
  w.database("motif-fugue", "fugue-2", null);
  for (const n of [0, 1]) w.files.delete(partPath(setIdAt(NIGHT - n * DAY), "motif-fugue", 0, "d1"));
  assert.match(await w.stops(), /motif-fugue's d1 store is lost: .* The copy from 2026-12-25 08:41 UTC has it/);
  w.files.delete(partPath(setIdAt(NIGHT - 2 * DAY), "motif-fugue", 0, "d1"));
  assert.match(await w.stops(), /motif-fugue's d1 store is lost: .* No copy of it can be restored: 2026-12-27 08:41: d1 is missing; /);
});

test("given a lost store that every copy has empty, then the deploy stops and says that nothing tells whether it ever held data", async () => {
  const w = world();
  await w.copy("motif-fugue", 1, { d1: 4, posts: 0 });
  await w.copy("motif-fugue", 0, { d1: 4, posts: 0 });
  w.database("motif-fugue", "fugue-1", "");
  remade(w);
  assert.match(await w.stops(), /posts store is lost: .* has nothing in it either, so nothing says whether it ever held data/);
});

test("given a lost store that the Owner had started empty, then it doesn't stop a deploy, until a copy has data in it again", async () => {
  const w = world();
  await w.copy("motif-repertoire", 3, { d1: 9 });
  await w.copy("motif-repertoire", 2, { d1: 0 }, { startedEmpty: ["d1"] });
  await w.copy("motif-repertoire", 1, { d1: 0 });
  w.database("motif-repertoire", "repertoire-2", null);
  assert.match(await w.passes(), /motif-repertoire: its d1 store is empty and was started empty; left alone/);
  w.seen.calls.length = 0;
  await w.copy("motif-repertoire", 0, { d1: 1 }, { resources: { d1: "repertoire-1" } });
  assert.match(await w.stops(), /motif-repertoire's d1 store is lost/);
});

test("given a store that a release adds to a component with copies, then it is new, not lost", async () => {
  const w = world();
  await w.copy("motif-fugue", 0, { d1: 4 });
  w.database("motif-fugue", "fugue-1", "");
  remade(w);
  assert.match(await w.passes(), /motif-fugue: its posts store is empty and is newer than its copies; left alone/);
});

test("given Fermata's client registrations and safety log lost, then they never stop a deploy", async () => {
  const w = world();
  await w.nights(1, 0);
  w.r2.set(FERMATA, { madeAt: NIGHT + DAY / 2, keys: new Set() });
  await w.passes();
  assert.equal(w.seen.copies, 0);
});

test("given a Worker that is gone while its data is there, then the deploy stops before it gets new keys, and names the copy with the old ones", async () => {
  for (const component of ["fermata", "motif-fugue", "motif-tonic"]) {
    const w = world();
    await w.nights(1, 0);
    w.workers.delete(`polyphony-${component}-production`);
    assert.ok((await w.stops()).includes(`${component}'s Worker is gone while its data is there, and a new one would get new keys, which its data can't be used with. The copy from 2026-12-27 08:41 UTC has the old ones.`));
  }
});

test("given Repertoire's Worker gone, which seals no key, then it is deployed again as it was", async () => {
  const w = world();
  w.workers.delete("polyphony-motif-repertoire-production");
  await w.passes();
  assert.equal(w.seen.copies, 0);
});

test("given a missing Worker whose stores hold only what migrations made, then nothing is lost with it", async () => {
  const w = world();
  await w.nights(0);
  w.database("motif-fugue", "fugue-1", "");
  emptied(w);
  w.workers.delete("polyphony-motif-fugue-production");
  await w.passes();
});

test("given a first install, new or stopped between its migrations and its Workers, then it says there is nothing to restore and carries on", async () => {
  const w = world();
  w.roster = [];
  w.workers.clear();
  w.r2.delete("polyphony-backup-production");
  for (const c of ["fermata", "motif-fugue", "motif-repertoire"]) w.database(c, `${c}-new`, null);
  w.kv.get("tonic-1").clear();
  emptied(w);
  const lines = await w.passes();
  for (const c of COMPONENTS) assert.match(lines, new RegExp(`^${c}: .*it has never had a copy: a first install, nothing to restore$`, "m"));
  for (const c of ["fermata", "motif-fugue", "motif-repertoire"]) w.database(c, `${c}-new`, "");
  await w.passes();
});

test("given a component that has had a good copy, when no copy of it can be checked, then an empty store or a missing Worker stops the deploy", async () => {
  const w = world();
  emptied(w);
  assert.match(await w.stops(), /motif-fugue: its posts store is empty, and there is no copy to compare it with, so whether it lost data can't be told/);
  const v = world();
  v.workers.delete("polyphony-fermata-production");
  v.r2.delete("polyphony-backup-production");
  assert.match(await v.stops(), /fermata: its Worker is gone, and there is no copy/);
});

test("security: given a component not on the list, when copies are there that don't verify, then it isn't taken for a first install; a night cut short is", async () => {
  const w = world();
  w.roster = [];
  emptied(w);
  const set = await w.copy("motif-fugue", 0, { d1: 4, posts: 2 });
  const path = indexPath(set, "motif-fugue");
  const signed = w.files.get(path);
  w.files.delete(path);
  assert.match(await w.passes(), /motif-fugue: its posts store is empty, and it has never had a copy/);
  w.seen.calls.length = 0;
  w.files.set(path, new TextEncoder().encode(new TextDecoder().decode(signed).replace(/"kid":"[^"]*"/, '"kid":"backup-planted"')));
  assert.match(await w.stops(), /no copy to compare it with \(2026-12-27 08:41: the index is signed by a key/);
});

test("security: given a planted copy that names the new, empty store, then a loss is still a loss", async () => {
  const w = world();
  await w.nights(1);
  w.database("motif-repertoire", "repertoire-2", null);
  await w.copy("motif-repertoire", 0, { d1: 5 });
  const path = indexPath(setIdAt(NIGHT), "motif-repertoire");
  const own = await w.copy("motif-tonic", 0, FULL["motif-tonic"]);
  w.files.set(path, w.files.get(indexPath(own, "motif-tonic")));
  assert.match(await w.stops(), /motif-repertoire's d1 store is lost/);
});

test("given a bucket with only a first Page in it and a Post floor above 0, then the Posts' index is lost, whatever a copy says, and the deploy stops", async () => {
  const w = world();
  await w.nights(0);
  remade(w, ["pages/index/current", "pages/a"]);
  w.d1.get("fugue-1").exec("UPDATE page_index_state SET generation = 1");
  const said = await w.stops();
  assert.match(said, /motif-fugue's posts store has lost index\/current, though something else is in it\. No deploy may write over it, so every deploy to production waits until it is put right\./);
  assert.equal(w.seen.copies, 0);
});

test("given the same with Posts and Pages swapped, then the Pages' index is lost", async () => {
  const w = world();
  w.d1.get("fugue-1").exec("UPDATE page_index_state SET generation = 1");
  assert.match(await w.stops(), /motif-fugue's posts store has lost pages\/index\/current, though/);
});

test("given Posts and never a Page, or a database from before Pages, then no Page index is asked for", async () => {
  const w = world();
  await w.passes();
  const v = world();
  v.database("motif-fugue", "fugue-1", "UPDATE index_state SET generation = 4", ["0001_fugue.sql"]);
  await v.passes();
});

test("given an empty bucket with the identity its copies name and a floor above 0, then it was emptied, not lost: named and left alone", async () => {
  const w = world();
  await w.nights(0);
  emptied(w);
  assert.match(await w.passes(), /its posts store is empty and is the one its copies name/);
});

test("given Fugue's database lost with Posts in its bucket, then only the database is lost: a floor that can't be asked is no answer", async () => {
  const w = world();
  await w.nights(0);
  w.d1.delete("fugue-1");
  const { problems } = await w.losses();
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^motif-fugue's d1 store is lost: it is gone/);
});

test("security: given Cloudflare can't be read, then the deploy stops instead of taking that for an empty or a healthy store", async () => {
  for (const name of ["workerMadeAt", "d1Name", "d1Rows", "kvTitle", "kvKeys", "r2MadeAt", "r2Keys"]) {
    const w = world();
    w.api[name] = async () => {
      throw new Error("Cloudflare API answered 500");
    };
    await assert.rejects(w.deploy(), /answered 500/, name);
    assert.deepEqual(w.seen.calls, [], name);
  }
  const w = world();
  emptied(w);
  w.api.r2List = w.api.kvKeys = async () => {
    throw new Error("Cloudflare API answered 500");
  };
  await assert.rejects(w.deploy(), /answered 500/);
});

test("security: given a deploy with no such check wired, then no migration runs", async () => {
  const w = world();
  const guard = () => assert.fail("nothing may run");
  await assert.rejects(deployWorkers({ components: ["fermata"], env: ENV, sha: "a".repeat(40), guard, api: w.api, manifest: readManifest({ workers: {} }), checkNames: async () => [], configs }), /lost data \(OPS-0005\): no check for it is wired/);
});

test("given verifying keys that are damaged, then an environment that lost nothing deploys, and one that may have doesn't", async () => {
  const w = world();
  w.keys = "not keys";
  await w.passes();
  w.seen.calls.length = 0;
  emptied(w);
  await assert.rejects(w.deploy(), (e) => !e.message.includes("not keys"));
  assert.deepEqual(w.seen.calls, []);
});

test("security: given losses, then what the public log gets names components, stores and times, never a store's id or a key's name", async () => {
  const w = world();
  await w.nights(1, 0);
  w.database("fermata", "fermata-2", null);
  w.kv.set("tonic-2", new Set());
  w.ids["motif-tonic"] = "tonic-2";
  emptied(w);
  const { lines, problems } = await w.losses();
  assert.doesNotMatch([...lines, ...problems].join("\n"), /fermata-[12]|tonic-[12]|polyphony-fugue|backup-|owner-1/);
});
