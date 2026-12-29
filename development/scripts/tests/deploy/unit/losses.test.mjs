// OPS-0005: a deploy never starts again empty after a loss. What a copy can
// bring back is loaded (load.test.mjs), and the rest stops it. Each case goes
// through deployWorkers, with real declarations, migrations, keys and
// signed copies, and a stand-in for what Cloudflare holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deployWorkers } from "../../../deploy/lib/workers.mjs";
import { readManifest } from "../../../deploy/lib/generated.mjs";
import { KV_SETTLES_MS } from "../../../backup/lib/losses.mjs";
import { indexPath, partPath, setIdAt } from "../../../../../edge/packages/backup/src/index.ts";
import { COMPONENTS, DAY, ENV, FERMATA, FULL, FUGUE, NIGHT, REPERTOIRE, TONIC, configs, emptied, pageIndex, postIndex, remade, world } from "./losses-world.mjs";

test("given nothing was lost, then the deploy goes on without reading a copy or waiting, so a broken backup never holds up a release", async () => {
  const w = world();
  assert.match(await w.passes(), /no store and no Worker with data was lost \(4 components checked\)/);
  assert.deepEqual([w.seen.copies, w.seen.waits], [0, []]);
});

test("given Fermata's database lost and made again empty, with no copy of it that can be used, then the deploy stops and names Cloudflare's undelete first", async () => {
  const w = world();
  const set = await w.copy("fermata", 0, FULL.fermata);
  w.files.delete(partPath(set, "fermata", 0, "d1"));
  w.database("fermata", "fermata-2", null);
  assert.ok((await w.stops()).includes("fermata's d1 store is lost: a new, empty one is in its place. First try Cloudflare's undelete, which loses nothing and works for 7 days after the deletion. No copy of it can be restored: "));
});

test("given a store that Cloudflare no longer has, as the production plan finds it before the apply, then it is lost", async () => {
  const w = world();
  await w.nights(0);
  w.d1.delete("repertoire-1");
  w.kv.delete("tonic-1");
  w.r2.delete(FUGUE);
  const { lines, problems } = await w.losses();
  assert.deepEqual(problems, []);
  assert.deepEqual(lines.map((l) => l.replace(/ UTC.*/, "")), ["motif-fugue: its posts store is lost: it is gone; 3 objects come back from the copy of 2026-12-27 08:41", "motif-fugue: its Worker's own keys go back to the ones in that copy, so one that was replaced since is undone: FUGUE_INDEX_SIGNING_KEY", "motif-repertoire: its d1 store is lost: it is gone; 30 rows come back from the copy of 2026-12-27 08:41", "motif-tonic: its profile store is lost: it is gone; 3 keys come back from the copy of 2026-12-27 08:41", "motif-tonic: its Worker's own keys go back to the ones in that copy, so one that was replaced since is undone: TONIC_SIGNING_KEY"]);
  assert.deepEqual(w.seen.waits, [], "a namespace that isn't there needs no second look");
});

test("given a lost KV, bucket and database, then the log names each, and only a database is said to have an undelete", async () => {
  const w = world();
  await w.nights(1, 0);
  w.newKv("motif-tonic", "tonic-2");
  remade(w);
  w.database("motif-repertoire", "repertoire-2", null);
  const lines = (await w.passes()).split("\n").filter((l) => l.includes(" is lost: "));
  assert.deepEqual(lines.map((l) => [l.replace(/;.*/, ""), l.includes("What was written since is lost; Cloudflare's undelete")]), [
    ["motif-fugue: its posts store is lost: a new, empty one is in its place", false],
    ["motif-repertoire: its d1 store is lost: a new, empty one is in its place", true],
    ["motif-tonic: its profile store is lost: a new, empty one is in its place", false],
  ]);
});

test("given a store lost and then copied each night while it was new and empty, then it is still lost, and the copy named is the one from before", async () => {
  const w = world();
  await w.nights(3, 2);
  w.database("motif-repertoire", "repertoire-2", null);
  await w.copy("motif-repertoire", 1, { d1: 0 });
  await w.copy("motif-repertoire", 0, { d1: 0 });
  assert.match(await w.passes(), /motif-repertoire: its d1 store is lost: .* come back from the copy of 2026-12-25 08:41 UTC \(20261225T084136Z\)/);
});

test("given a KV that answers empty from an old list, then it is asked again after 65 seconds, and the deploy goes on", async () => {
  const w = world();
  w.kv.get("tonic-1").clear();
  w.settle = () => w.kv.get("tonic-1").set("profile/current", "{}");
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
  assert.match((await w.losses()).lines.join("\n"), /motif-fugue: its d1 store is lost: .* come back from the copy of 2026-12-25 08:41 UTC \(20261225T084136Z\) \(newer ones passed over: 2026-12-27 08:41: d1 is missing; /);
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
  assert.match(await w.passes(), /motif-repertoire: its d1 store is lost: .* from the copy of 2026-12-27 08:41 UTC \(20261227T084136Z\)/);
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
  w.r2.set(FERMATA, { madeAt: NIGHT + DAY / 2, keys: new Map() });
  await w.passes();
  assert.equal(w.seen.copies, 0);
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
  assert.match(await w.passes(), /motif-repertoire: its d1 store is lost: .* from the copy of 2026-12-26 08:41 UTC \(20261226T084136Z\)/);
});

test("given a bucket with only a first Page in it and a Post floor above 0, then the Posts' index is lost, whatever a copy says, and the deploy stops", async () => {
  const w = world();
  await w.nights(0);
  remade(w, { "pages/index/current": pageIndex(1, "a"), "pages/a": "A Page." });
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
  const { lines, problems } = await w.losses();
  assert.deepEqual(problems, []);
  assert.match(lines.join("\n"), /^motif-fugue: its d1 store is lost: it is gone; [^\n]*\nmotif-fugue: its Worker's own keys go back [^\n]*$/);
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
  w.api.r2Objects = w.api.kvKeys = async () => {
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
  w.newKv("motif-tonic", "tonic-2");
  emptied(w);
  const { lines, problems } = await w.losses();
  assert.doesNotMatch([...lines, ...problems].join("\n"), /fermata-[12]|tonic-[12]|polyphony-fugue|backup-|owner-1/);
});

test("given a bucket whose Post index lists nothing, since the only Post was taken down, then nothing was lost", async () => {
  const w = world();
  await w.nights(1, 0);
  w.r2.get(FUGUE).keys = new Map([["index/current", postIndex(5)]]);
  await w.passes();
  assert.equal(w.seen.copies, 0);
});

test("security: given a held Worker whose storage this run prepares, when its database was lost, then the run stops before the migrations that would hide it", async () => {
  const w = world();
  await w.nights(1, 0);
  w.components = COMPONENTS.filter((c) => c !== "motif-repertoire");
  w.prepared = ["motif-repertoire"];
  w.workers.delete("polyphony-motif-repertoire-production");
  w.database("motif-repertoire", "repertoire-2", null);
  assert.match(await w.stops(), /motif-repertoire's d1 store is lost: a new, empty one is in its place/);
});

test("given a held Worker whose storage this run prepares, when only its Worker isn't there, then it lost nothing and gets no marker", async () => {
  const w = world();
  await w.nights(1, 0);
  w.components = COMPONENTS.filter((c) => c !== "motif-fugue");
  w.prepared = ["motif-fugue"];
  w.loseWorker("motif-fugue");
  await w.passes();
  assert.equal(w.marker("motif-fugue"), null);
});
