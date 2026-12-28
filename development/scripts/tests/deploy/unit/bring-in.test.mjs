// OPS-0005 PR 6d: a component whose bucket has no copy a deploy can use gets
// one from Backblaze. The setup's own run makes the keys here, and the stored
// ones are used as they lie in GitHub, so the two can't disagree about them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { backblaze } from "../../../backup/lib/backblaze.mjs";
import { openOutside } from "../../../backup/lib/bring-in.mjs";
import { ADD_KEY, OUTSIDE, READ_KEY } from "../../../backup/lib/outside-key.mjs";
import { setUp } from "../../../backup/lib/outside-store.mjs";
import { indexPath, partPath, setIdAt } from "../../../../../edge/packages/backup/src/index.ts";
import { ACCOUNT, MASTER, fakeB2, fakeGh } from "./b2-world.mjs";
import { COMPONENTS, COPIES, DAY, ENV, FULL, NIGHT, emptied, remade, world } from "./losses-world.mjs";

const LAST = setIdAt(NIGHT);
const BEFORE = setIdAt(NIGHT - DAY);
const REPERTOIRE = "motif-repertoire";
const loseLessons = (w) => w.database(REPERTOIRE, "repertoire-2", null);
const lessons = (w) => (w.d1.get(w.ids[REPERTOIRE]).prepare("SELECT name FROM sqlite_master WHERE name = 'lessons'").all().length === 0 ? 0 : w.d1.get(w.ids[REPERTOIRE]).prepare("SELECT id FROM lessons").all().length);
const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex");
const flipped = (bytes) => bytes.map((b) => b ^ 1);

/** Two nights in both places (good ones, unless `nights` says otherwise), and then `losses`. `b2` is Backblaze, `add` its bucket as the `backup` Worker's key sees it. */
async function both({ page, nights = (w) => w.nights(1, 0), losses = [loseLessons, (w) => w.files.clear()] } = {}) {
  const w = world();
  await nights(w);
  const [b2, gh] = [fakeB2({ page }), fakeGh()];
  const answers = [MASTER.id, MASTER.secret];
  await setUp({ gh, open: (key) => backblaze(key, b2.fetchImpl), log: () => {}, ask: async () => answers.shift() });
  const store = await backblaze(gh.stored[ENV][ADD_KEY], b2.fetchImpl);
  const [bucketId] = store.buckets;
  const add = { put: (path, bytes) => store.upload(bucketId, path, bytes, sha1(bytes)), hide: (path) => store.call("b2_hide_file", { bucketId, fileName: path }) };
  const kept = new Map(w.files);
  for (const [path, bytes] of kept) await add.put(path, bytes);
  const asked = { opened: 0, waits: [] };
  w.outside = { open: () => (asked.opened++, openOutside(gh.stored[ENV][READ_KEY], { fetchImpl: b2.fetchImpl, wait: async (ms) => asked.waits.push(ms) })) };
  for (const f of losses) f(w);
  b2.calls.length = 0;
  return { w, b2, gh, add, kept, asked };
}
/** A deploy that stops, and what it said. Nothing but files of a copy may have been put anywhere. */
async function stops(w) {
  let said;
  await assert.rejects(w.deploy(), (e) => ((said = e.message), true));
  assert.deepEqual(w.seen.calls, [], "nothing is migrated or deployed");
  for (const x of w.seen.writes) assert.match(x, /^r2 put sets\//);
  assert.ok(!/sentinel/.test(said), said);
  return said;
}

test("given a lost store and an empty bucket of copies, when staging deploys, then the newest copy comes back from Backblaze, whole, and is loaded in the same run", async () => {
  for (const page of [1000, 3]) {
    const { w, kept } = await both({ page });
    const said = await w.passes();
    assert.match(said, /motif-repertoire: the copy from 2026-12-27 08:41 UTC \(20261227T084136Z\) was brought from Backblaze into Cloudflare's bucket/);
    assert.match(said, /30 rows come back from the copy of 2026-12-27 08:41 UTC \(20261227T084136Z\)/);
    assert.equal(lessons(w), 1);
    const mine = [...kept].filter(([k]) => k.startsWith(`sets/${LAST}/${REPERTOIRE}/`));
    assert.deepEqual([...w.files.keys()].toSorted(), mine.map(([k]) => k).toSorted(), "that copy and nothing else");
    for (const [k, bytes] of mine) assert.deepEqual(Buffer.from(w.files.get(k)), Buffer.from(bytes));
    assert.equal(w.seen.writes.findLastIndex((x) => x.startsWith("r2 put sets/")), w.seen.writes.indexOf(`r2 put ${indexPath(LAST, REPERTOIRE)}`), "the index comes last");
    assert.doesNotMatch(await w.passes(), /Backblaze/);
  }
});

test("security: given production, then the plan says that the copy would come from Backblaze and names none, the approved run only brings it in, and the next plan names it before anything is loaded", async () => {
  const { w, asked } = await both();
  const first = await w.approve();
  assert.deepEqual(first.problems, []);
  assert.deepEqual(w.approved, { [REPERTOIRE]: OUTSIDE });
  assert.match(first.lines.join("\n"), /there is no copy to compare it with.*\nmotif-repertoire: no copy in Cloudflare can be used, so once approved the production job looks for one at Backblaze.*It loads nothing, for any component/);
  assert.equal(asked.opened, 0, "the plan doesn't read Backblaze");

  const said = await stops(w);
  assert.match(said, /the copy from 2026-12-27 08:41 UTC \(20261227T084136Z\) was brought from Backblaze into Cloudflare's bucket, as approved, and nothing was loaded\. Run the deploy workflow again/);
  assert.equal(lessons(w), 0);

  const second = await w.approve();
  assert.deepEqual(w.approved, { [REPERTOIRE]: LAST });
  assert.match(second.lines.join("\n"), /that copy was put in the bucket on 2026-12-28 08:41 UTC, well after its own night: it came from Backblaze, unless someone else put it there/);
  await w.passes();
  assert.equal(lessons(w), 1);
  assert.equal(asked.opened, 1);
});

test("security: given an approved plan that named a copy or nothing, then the production job doesn't ask Backblaze, whatever became of the copies since", async () => {
  for (const loseFirst of [true, false]) {
    const { w, asked } = await both({ losses: loseFirst ? [loseLessons] : [] });
    await w.approve();
    assert.deepEqual(w.approved, loseFirst ? { [REPERTOIRE]: LAST } : {});
    if (!loseFirst) loseLessons(w);
    w.files.clear();
    assert.match(await stops(w), /Backblaze wasn't asked for a copy, since the approved plan didn't say so/);
    assert.deepEqual([asked.opened, w.seen.writes], [0, []]);
  }
});

test("security: given a plan that only allowed bringing a copy in, when Cloudflare has a usable one by then, then production doesn't load that one either", async () => {
  const { w, kept } = await both();
  await w.approve();
  for (const [k, v] of kept) w.files.set(k, v);
  assert.match(await stops(w), /the approved plan found no copy of motif-repertoire to use, so it only allowed bringing one from Backblaze, and this run would use the one from 2026-12-27/);
  assert.deepEqual(w.seen.writes, []);
});

test("security: given one component with a copy in Cloudflare and one without, then production's run that brings the second one's in loads neither", async () => {
  const { w } = await both({ losses: [loseLessons, (v) => remade(v), (v) => { for (const k of v.files.keys()) if (k.includes(REPERTOIRE)) v.files.delete(k); }] });
  await w.approve();
  assert.deepEqual(w.approved, { "motif-fugue": LAST, [REPERTOIRE]: OUTSIDE });
  await stops(w);
  assert.equal(w.r2.get("polyphony-fugue-production").keys.size, 0);
  await w.approve();
  assert.deepEqual(w.approved, { "motif-fugue": LAST, [REPERTOIRE]: LAST });
  await w.passes();
});

test("security: given a stolen key that hid every file and planted newer versions, junk indexes, a made-up night and an index from another night, then the copy that was signed comes back", async () => {
  const { w, add, kept } = await both();
  const later = setIdAt(NIGHT + DAY);
  for (const [path, bytes] of kept) {
    await add.hide(path);
    await add.put(path, flipped(bytes));
    await add.put(path, Buffer.from("junk"));
  }
  await add.put(indexPath(LAST, REPERTOIRE), kept.get(indexPath(BEFORE, REPERTOIRE)));
  await add.put(indexPath(LAST, REPERTOIRE), Buffer.alloc(70_000, "x"));
  await add.put(indexPath(later, REPERTOIRE), kept.get(indexPath(LAST, REPERTOIRE)));
  await add.put(partPath(later, REPERTOIRE, 0, "d1"), kept.get(partPath(LAST, REPERTOIRE, 0, "d1")));
  await add.put("sets/x/motif-repertoire/index.json", Buffer.from("{}"));
  // A mark that hides a file is no file, also where nothing else is left.
  await add.hide(indexPath(setIdAt(NIGHT + 2 * DAY), REPERTOIRE));
  assert.match(await w.passes(), /the copy from 2026-12-27 08:41 UTC \(20261227T084136Z\) was brought from Backblaze/);
  assert.equal(lessons(w), 1);
  for (const [k, bytes] of w.files) assert.deepEqual(Buffer.from(bytes), Buffer.from(kept.get(k)));
});

test("security: given junk that was planted before the good files, or an index too large to be one, then the good ones are used and the large one isn't fetched", async () => {
  const { w, b2, kept } = await both();
  const path = indexPath(LAST, REPERTOIRE);
  const [, ...genuine] = b2.files;
  const { bucketId } = genuine.find((f) => f.fileName === path);
  // Oldest is last.
  b2.files.push({ fileName: path, bucketId, fileId: "early", action: "upload", contentLength: 4, bytes: Buffer.from("junk") }, { fileName: path, bucketId, fileId: "large", action: "upload", contentLength: 70_000, bytes: Buffer.alloc(70_000) });
  const part = partPath(LAST, REPERTOIRE, 0, "d1");
  b2.files.push({ fileName: part, bucketId, fileId: "swapped", action: "upload", contentLength: kept.get(part).length, bytes: flipped(kept.get(part)) }, { fileName: part, bucketId, fileId: "longer", action: "upload", contentLength: 70_000, bytes: Buffer.alloc(70_000) });
  const { fetchImpl } = b2;
  const ids = [];
  b2.fetchImpl = undefined;
  w.outside = { open: async () => {
    const reader = await openOutside(b2.key, { fetchImpl });
    return { ...reader, read: (id) => (ids.push(id), reader.read(id)) };
  } };
  b2.key = [...b2.keys].filter(([, k]) => k.name === `polyphony-backup-${ENV}-read`).map(([id, k]) => `${id}:${k.secret}`)[0];
  assert.match(await w.passes(), /the copy from 2026-12-27 08:41 UTC \(20261227T084136Z\) was brought from Backblaze/);
  assert.equal(lessons(w), 1);
  assert.deepEqual(Buffer.from(w.files.get(part)), Buffer.from(kept.get(part)));
  assert.deepEqual(["early", "large", "swapped", "longer"].filter((id) => ids.includes(id)), ["early", "swapped"]);
});

test("given last night's part altered or missing at Backblaze too, or its id on the list, then the one from the night before is brought", async () => {
  const part = partPath(LAST, REPERTOIRE, 0, "d1");
  const spoil = {
    altered: [({ b2 }) => { const f = b2.files.find((x) => x.fileName === part); f.bytes = flipped(f.bytes); }, "d1 was altered"],
    missing: [({ b2 }) => b2.files.splice(b2.files.findIndex((x) => x.fileName === part), 1), "d1 is missing"],
    listed: [({ w }) => (w.passOver = { [REPERTOIRE]: [LAST] }), "passed-over.json lists it"],
  };
  for (const [how, [f, why]] of Object.entries(spoil)) {
    const brought = `the copy from 2026-12-26 08:41 UTC (20261226T084136Z) was brought from Backblaze into Cloudflare's bucket (newer ones there passed over: 2026-12-27 08:41: ${why})`;
    // The Owner approves losing a day more, so production's run says it as well, and the next plan, which can't know, says where.
    const approved = await both();
    f(approved);
    await approved.w.approve();
    assert.ok((await stops(approved.w)).includes(`${brought}, as approved`), how);
    assert.match((await approved.w.approve()).lines.join("\n"), /Whether Backblaze has a newer one that can't be used stands in the log of the run that brought it/);
    const at = await both();
    f(at);
    const said = await at.w.passes();
    assert.ok(said.includes(brought), said);
    if (how === "listed") assert.match(said, /passed-over\.json lists 20261227T084136Z, which is the id of none of its copies in Cloudflare's bucket; not used/);
    assert.equal(lessons(at.w), 1, how);
  }
});

test("given last night's copy signed and whole, but not one that can be loaded or that has the Worker's keys, then the one from the night before is brought", async () => {
  const posts = await both({
    nights: async (w) => {
      await w.nights(1);
      w.beside.set("index/current", { custom: { a: "b" } });
      await w.seal("motif-fugue");
      await w.nights(0);
      w.beside.clear();
    },
    losses: [(w) => remade(w), (w) => w.files.clear()],
  });
  const keys = await both({
    nights: async (w) => {
      await w.nights(1, 0);
      await w.copy("motif-tonic", 0, FULL["motif-tonic"], { keys: w.files.get([...w.files.keys()].find((k) => k.startsWith(`sets/${LAST}/fermata/`) && k.endsWith("-secrets.age"))) });
    },
    losses: [(w) => w.loseWorker("motif-tonic"), (w) => w.files.clear()],
  });
  for (const { w } of [posts, keys]) {
    assert.match(await w.passes(), /the copy from 2026-12-26 08:41 UTC \(20261226T084136Z\) was brought from Backblaze/);
    assert.ok([...w.files.keys()].every((k) => k.startsWith(`sets/${BEFORE}/`)));
  }
});

test("given Backblaze busy for a moment, then the deploy waits and goes on", async () => {
  for (const status of [408, 429, 500, 503]) {
    const { w, b2, asked } = await both();
    Object.assign(b2, { busy: "b2_list_file_versions", status });
    const { fetchImpl } = b2;
    const key = [...b2.keys].filter(([, k]) => k.name === `polyphony-backup-${ENV}-read`).map(([id, k]) => `${id}:${k.secret}`)[0];
    w.outside.open = () => openOutside(key, { fetchImpl, wait: async (ms) => (asked.waits.push(ms), (b2.busy = null)) });
    await w.passes();
    assert.deepEqual(asked.waits, [2_000]);
  }
});

test("security: given a list of copies to pass over with an id that is no copy's, when a copy was brought from Backblaze, then the deploy still stops on a mistyped one", async () => {
  const { w } = await both();
  w.passOver = { [REPERTOIRE]: ["2026-12-27 08:41"] };
  assert.match(await stops(w), /passed-over\.json lists 2026-12-27 08:41 for it, which is the id of none of its copies/);
});

test("given a component that is held from deploys, then Backblaze isn't asked for it", async () => {
  const hold = (w) => {
    w.components = COMPONENTS.filter((c) => c !== REPERTOIRE);
    w.prepared = [REPERTOIRE];
  };
  const empty = await both({ losses: [loseLessons, (w) => w.files.clear(), hold] });
  assert.match(await stops(empty.w), /there is no copy to compare it with/);
  // A restore that stopped, before and after its data was in.
  const stages = new Set();
  for (let n = 2; stages.size < 2; n++) {
    const { w, asked } = await both({ losses: [loseLessons] });
    w.stopBefore = n;
    await assert.rejects(w.deploy(), /the run stopped here/);
    w.stopBefore = Infinity;
    stages.add(w.marker(REPERTOIRE).stage);
    w.files.clear();
    hold(w);
    assert.match(await w.stops(), /only a run that deploys its Worker goes on with it|which can't be used: it is gone/);
    assert.equal(asked.opened, 0);
  }
  assert.equal(empty.asked.opened, 0);
});

test("security: given a key that reads more than one bucket, then no copy is taken with it", async () => {
  const { w, b2 } = await both();
  for (const [, k] of b2.keys) if (k.name === `polyphony-backup-${ENV}-read`) k.bucketIds = [...k.bucketIds, "bucket-9"];
  assert.match(await stops(w), /POLYPHONY_BACKUP_OUTSIDE_READ_KEY is not a key for one bucket/);
});

test("given Backblaze down, a key that is missing, the account's own or refused, or no copy there, then the deploy stops, says which, and changes nothing", async () => {
  const cases = [
    [({ b2 }) => (b2.busy = "b2_list_file_versions"), /no copy could be brought from Backblaze: Backblaze b2_list_file_versions answered 503 \(service_unavailable\)/],
    [({ b2 }) => (b2.busy = "b2_download_file_by_id"), /Backblaze b2_download_file_by_id answered 503 \(service_unavailable\)/],
    [({ w, asked }) => (w.outside.open = () => openOutside("0a1:sentinel-key", { fetchImpl: async () => { throw new TypeError("sentinel-host"); }, wait: async (ms) => asked.waits.push(ms) })), /POLYPHONY_BACKUP_OUTSIDE_READ_KEY is not set, or isn't a Backblaze application key/],
    [({ w, asked }) => (w.outside.open = () => openOutside(`${ACCOUNT}0000000000001:sentinel-key`, { fetchImpl: async () => { throw new TypeError("sentinel-host"); }, wait: async (ms) => asked.waits.push(ms) })), /no copy could be brought from Backblaze: Backblaze did not answer/],
    [({ w }) => (w.outside.open = () => openOutside(undefined)), /POLYPHONY_BACKUP_OUTSIDE_READ_KEY is not set/],
    [({ b2 }) => b2.keys.clear(), /Backblaze b2_authorize_account answered 401 \(unauthorized\)/],
    [({ b2 }) => b2.files.splice(0), /Backblaze has no copy that can be used either: it has no copy there/],
    [({ b2 }) => b2.files.splice(0, b2.files.length, ...b2.files.filter((f) => !f.fileName.includes(REPERTOIRE))), /Backblaze has no copy that can be used either: it has no copy there/],
  ];
  for (const [spoil, says] of cases) {
    const at = await both();
    spoil(at);
    const said = await stops(at.w);
    assert.match(said, says);
    assert.match(said, /See development\/runbooks\/restore\.md\.$/);
    assert.deepEqual(at.w.seen.writes, []);
    assert.deepEqual(at.asked.waits.slice(0, 2).toSorted((a, b) => a - b).slice(0, 1), /503|did not answer/.test(says.source) ? [2_000] : [], "a passing trouble is waited out first");
  }
});

test("given nothing lost, or a copy in Cloudflare that will do, or a first install, then Backblaze isn't asked", async () => {
  const none = await both({ losses: [(w) => w.files.clear()] });
  await none.w.passes();
  const usable = await both({ losses: [loseLessons] });
  await usable.w.passes();
  const fresh = await both();
  fresh.w.roster = [];
  await fresh.w.passes();
  for (const { asked, b2 } of [none, usable, fresh]) assert.deepEqual([asked.opened, b2.calls], [0, []]);
});

test("given a run that stops while a copy is being brought in, at any file, then the next one finishes it", async () => {
  const count = [...(await both()).kept.keys()].filter((k) => k.startsWith(`sets/${LAST}/${REPERTOIRE}/`)).length;
  for (let n = 0; n < count; n++) {
    const { w } = await both();
    w.stopBefore = n;
    await assert.rejects(w.deploy(), /the run stopped here/);
    assert.ok(!w.files.has(indexPath(LAST, REPERTOIRE)));
    w.stopBefore = Infinity;
    await w.passes();
    assert.equal(lessons(w), 1);
    assert.equal(w.seen.writes.filter((x) => x.startsWith("r2 put sets/")).length, count - n, "what is there already isn't put again");
  }
});

test("given a restore that stopped and whose copy is gone from Cloudflare, then that very copy is brought back, and no newer one", async () => {
  for (const production of [false, true]) {
    const { w, kept } = await both({ losses: [loseLessons, (v) => { for (const k of v.files.keys()) if (k.startsWith(`sets/${LAST}/`)) v.files.delete(k); }] });
    if (production) await w.approve();
    w.stopBefore = 2;
    await assert.rejects(w.deploy(), /the run stopped here/);
    w.stopBefore = Infinity;
    assert.equal(w.marker(REPERTOIRE).set, BEFORE);
    // One of its parts is altered: production-plan has to see that too, or it would never look further.
    w.files.set(partPath(BEFORE, REPERTOIRE, 0, "d1"), flipped(kept.get(partPath(BEFORE, REPERTOIRE, 0, "d1"))));
    if (production) {
      const plan = await w.approve();
      assert.deepEqual(w.approved, { [REPERTOIRE]: OUTSIDE });
      assert.match(plan.lines.join("\n"), /It puts the one from 2026-12-26 08:41 UTC \(20261226T084136Z\), which the restore began with, into Cloudflare's bucket and stops/);
      await stops(w);
      await w.approve();
      assert.deepEqual(w.approved, { [REPERTOIRE]: BEFORE });
    }
    await w.passes();
    assert.equal(lessons(w), 1);
    assert.equal(w.marker(REPERTOIRE), null);
    assert.ok(!w.files.has(indexPath(LAST, REPERTOIRE)));
  }
});

test("security: given an unfinished restore whose copy was only to be brought in, when that copy is usable by then, then production doesn't go on with it; and one that is on the list isn't looked for", async () => {
  const { w, kept, asked } = await both({ losses: [loseLessons] });
  await w.approve();
  w.stopBefore = 2;
  await assert.rejects(w.deploy(), /the run stopped here/);
  w.stopBefore = Infinity;
  w.files.clear();
  await w.approve();
  assert.deepEqual(w.approved, { [REPERTOIRE]: OUTSIDE });
  for (const [k, v] of kept) w.files.set(k, v);
  assert.match(await w.stops(), /a restore isn't finished, and the approved plan found no copy of motif-repertoire to use/);
  assert.deepEqual(w.seen.writes, []);
  w.files.clear();
  w.passOver = { [REPERTOIRE]: [LAST] };
  const { problems } = await w.approve();
  assert.match(problems.join(), /its restore marker names the copy of 2026-12-27 08:41 UTC \(20261227T084136Z\), which can't be used/);
  assert.deepEqual([w.approved, asked.opened], [{}, 0]);
});

test("given the account's bucket gone too, then production goes on to the apply that makes it, and only then brings the copy in", async () => {
  const { w, asked } = await both({ losses: [loseLessons, (v) => (v.files.clear(), v.r2.delete(COPIES))] });
  const plan = (await w.approve()).lines.join("\n");
  assert.match(plan, /that bucket is gone too, so the job first applies the infrastructure plan, .* a new, empty store in place of each one that is gone\. .*undelete a database deleted less than 7 days ago before you approve/);
  assert.doesNotMatch(plan, /was lost \(/);
  assert.deepEqual(w.approved, { [REPERTOIRE]: OUTSIDE });
  w.outside.beforeApply = true;
  const before = await w.losses();
  assert.deepEqual([before.problems, before.restores, asked.opened], [[], [], 0]);
  assert.match(before.lines.join("\n"), /it lost data, and the bucket for its copies is gone too\. This run applies the infrastructure plan first/);
  assert.doesNotMatch(before.lines.join("\n"), /no store and no Worker with data was lost/);
  delete w.outside.beforeApply;
  assert.match(await stops(w), /there is no bucket to bring a copy from Backblaze into/);
  w.r2.set(COPIES, { madeAt: NIGHT + DAY, keys: null });
  assert.match(await stops(w), /was brought from Backblaze into Cloudflare's bucket, as approved/);
  // With the bucket there, the copy is brought before the apply, so nothing new is in the way of an undelete.
  const other = await both();
  assert.doesNotMatch((await other.w.approve()).lines.join("\n"), /applies the infrastructure plan/);
  other.w.outside.beforeApply = true;
  assert.match((await other.w.losses()).problems.join(), /was brought from Backblaze/);
});

test("given a store that no copy has data for, in either place, then the deploy stops and says that bringing it changes nothing", async () => {
  const w0 = await both({ losses: [(w) => emptied(w), (w) => remade(w)] });
  const { w, add } = w0;
  w.files.clear();
  const set = await w.copy("motif-fugue", -1, { d1: 20, posts: 0 }, { resources: { posts: "another" } });
  for (const [k, v] of w.files) await add.put(k, v);
  w0.b2.files.splice(0, w0.b2.files.length, ...w0.b2.files.filter((f) => f.fileName.includes(set)));
  assert.match(await stops(w), /The copy from 2026-12-28 08:41 UTC \(20261228T084136Z\) has nothing in it either.* is in Cloudflare's bucket already, so bringing it changes nothing/);
});

test("security: given Fermata's database lost and no copy in Cloudflare, then the first approval brings one in from Backblaze, the next plan names it as the first one said, and the second approval loads it and does the last step", async () => {
  const losses = [(v) => v.database("fermata", "fermata-2", null), (v) => v.files.clear(), (v) => v.log({ kind: "lockdown", at: NIGHT + 3600, id: "1", state: "on" })];
  const { w } = await both({ losses });
  const first = await w.approve();
  assert.deepEqual([first.problems, w.approved], [[], { fermata: OUTSIDE }]);
  assert.match(first.lines.join("\n"), /fermata: no copy in Cloudflare can be used, .* It loads nothing, for any component: the next plan names that copy, with its time, for your approval/);
  assert.match(await stops(w), /fermata: the copy from 2026-12-27 08:41 UTC \(20261227T084136Z\) was brought from Backblaze into Cloudflare's bucket, as approved, and nothing was loaded/);
  assert.equal(w.d1.get("fermata-2").prepare("SELECT count(*) AS n FROM sqlite_master").get().n, 0);

  const second = await w.approve();
  assert.deepEqual([second.problems, w.approved], [[], { fermata: LAST }]);
  assert.match(second.lines.join("\n"), /come back from the copy of 2026-12-27.*\nfermata: after that and before its Worker is deployed.*\nfermata: that copy was put in the bucket on .* it came from Backblaze/);
  await w.passes();
  assert.equal(w.d1.get("fermata-2").prepare("SELECT count(*) AS n FROM audit_log WHERE event = 'granted'").get().n, 1);
  assert.deepEqual(w.d1.get("fermata-2").prepare("SELECT state FROM lockdown_events").all().map((r) => r.state), ["on"]);
  assert.equal(w.marker("fermata"), null);
});

test("security: given the safety log's part of Backblaze's newest copy was altered, then an older one is brought in for Fermata's database", async () => {
  const { w, b2 } = await both({ losses: [(v) => v.database("fermata", "fermata-2", null), (v) => v.files.clear()] });
  const file = b2.files.find((f) => f.fileName === partPath(LAST, "fermata", 2, "safety"));
  file.bytes = flipped(file.bytes);
  assert.match(await w.passes(), /fermata: the copy from 2026-12-26 08:41 UTC .* was brought from Backblaze .*safety was altered/);
});

test("given Tonic's Worker gone with every copy in Cloudflare, then its old keys come back from Backblaze's", async () => {
  const { w } = await both({ losses: [(v) => v.loseWorker("motif-tonic"), (v) => v.files.clear()] });
  assert.match(await w.passes(), /motif-tonic: its Worker is gone while its data is there; the new one gets its old keys back, from the copy of 2026-12-27/);
});
