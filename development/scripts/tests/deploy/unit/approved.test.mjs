// OPS-0005 PR 6c: production loads only the copy that production-plan named
// before the approval. The plan holds no recovery key, so it can't see all
// that the job sees; what differs then stops the job, before it writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DECLARATIONS, PASSED_OVER } from "../../../backup/lib/copies.mjs";
import { newIdentity, recipientEntry } from "../../../backup/lib/recovery-keys.mjs";
import { approvedCopies, copiesOutput } from "../../../deploy/lib/plan-digest.mjs";
import { partPath, setIdAt, setTime } from "../../../../../edge/packages/backup/src/index.ts";
import { DAY, FULL, NIGHT, OLD, remade, signingKey, stored, world } from "./losses-world.mjs";
import { openersOf } from "../../../backup/lib/restore.mjs";

const LAST = setIdAt(NIGHT);
const BEFORE = setIdAt(NIGHT - DAY);
const lose = {
  repertoire: (w) => w.database("motif-repertoire", "repertoire-2", null),
  posts: (w) => remade(w),
  clients: (w) => w.newKv("clients", "clients-2"),
};
async function after(...losses) {
  const w = world();
  await w.nights(1, 0);
  for (const f of losses) f(w);
  return w;
}
/** Last night's copy of Fugue opens, but holds an object that can't be put back; the one before it is good. */
async function unloadable() {
  const w = world();
  await w.nights(1);
  w.beside.set("index/current", { custom: { a: "b" } });
  await w.seal("motif-fugue");
  await w.nights(0);
  w.beside.clear();
  lose.posts(w);
  return w;
}
/** The same size, and not what was signed. */
const alter = (w, set, component, order, store) => {
  const path = partPath(set, component, order, store);
  w.files.set(path, w.files.get(path).map((b) => b ^ 1));
};
const stopAt = async (w, n) => {
  w.stopBefore = n;
  await assert.rejects(w.deploy(), /the run stopped here/);
  w.stopBefore = Infinity;
};

test("given lost stores and a lost Worker, when the plan is approved, then production loads the copies it named", async () => {
  const w = await after(lose.repertoire, lose.posts, (v) => v.loseWorker("motif-tonic"));
  const { problems } = await w.approve();
  assert.deepEqual(problems, []);
  assert.deepEqual(w.approved, { "motif-fugue": LAST, "motif-repertoire": LAST, "motif-tonic": LAST });
  await w.passes();
});

test("security: given a part of the newest copy that was altered at the same size, then the plan names the older copy itself, and production loads that one", async () => {
  for (const [loss, component, order, store] of [[lose.repertoire, "motif-repertoire", 0, "d1"], [lose.posts, "motif-fugue", 1, "posts"], [(w) => w.loseWorker("motif-tonic"), "motif-tonic", 1, "secrets"]]) {
    const w = await after(loss);
    alter(w, LAST, component, order, store);
    const { lines } = await w.approve();
    assert.deepEqual(w.approved, { [component]: BEFORE });
    assert.match(lines.join("\n"), /from the copy of 2026-12-26 08:41 UTC \(20261226T084136Z\)/);
    assert.match(await w.passes(), /from the copy of 2026-12-26 08:41 UTC \(20261226T084136Z\)/);
  }
});

test("security: given a copy that is altered after the approval, then production stops before it writes anything, and doesn't take the older one", async () => {
  const w = await after(lose.repertoire);
  await w.approve();
  alter(w, LAST, "motif-repertoire", 0, "d1");
  assert.match(await w.stops(), /motif-repertoire: its d1 store is lost, and the approved plan named the copy of motif-repertoire from 2026-12-27 08:41 UTC \(20261227T084136Z\), which can't be used \(its d1 part was altered\)\. The one from 2026-12-26 08:41 UTC \(20261226T084136Z\) isn't used without a new approval\./);
});

test("security: given a copy that opens and can't be loaded, then production stops before it writes anything; once that copy is on the list, the next plan names the older one", async () => {
  const w = await unloadable();
  await w.approve();
  assert.deepEqual(w.approved, { "motif-fugue": LAST }, "the plan can't open it, so it can't know");
  assert.match(await w.stops(), /the approved plan named the copy of motif-fugue from 2026-12-27 08:41 UTC \(20261227T084136Z\), which can't be used \(.*metadata that can't be put back.*\)\. The one from 2026-12-26/);
  // The id is the one that the stop printed, which has a second that no time in the runbook or the log shows.
  const [, printed] = /named the copy of motif-fugue from [^(]* \((\w+)\)/.exec(await w.stops());
  assert.ok(!printed.endsWith("00Z"));
  w.passOver = { "motif-fugue": [printed] };
  const { lines } = await w.approve();
  assert.match(lines.join("\n"), /from the copy of 2026-12-26 08:41 UTC \(20261226T084136Z\) \(newer ones passed over: 2026-12-27 08:41: passed-over\.json lists it\)/);
  await w.passes();
  const staging = await unloadable();
  assert.match(await staging.passes(), /from the copy of 2026-12-26/, "where nobody approves, the run falls back by itself");
});

test("security: given a list of copies to pass over with an id that none of a lost component's copies has, then the plan stops and says so, as staging does; an old id does no harm", async () => {
  for (const wrong of ["20261227T084100Z", "2026-12-27 08:41", "20271227T084136Z"]) {
    const w = await after(lose.repertoire);
    w.passOver = { "motif-repertoire": [BEFORE, wrong] };
    const said = `motif-repertoire: its d1 store is lost, and passed-over.json lists ${wrong} for it, which is the id of none of its copies. Take the id from the line that names the copy.`;
    const { problems } = await w.approve();
    assert.ok(problems[0].startsWith(said), problems[0]);
    w.approved = undefined;
    assert.ok((await w.stops()).includes(said));
  }
  const old = await after(lose.repertoire);
  old.passOver = { "motif-repertoire": [setIdAt(NIGHT - 31 * DAY)] };
  assert.match((await old.approve()).lines.join("\n"), /passed-over\.json lists 20261126T084136Z, which is the id of none of its copies and is over 30 days older/);
  assert.deepEqual(old.approved, { "motif-repertoire": LAST });
  await old.passes();
  const month = await after(lose.repertoire);
  month.passOver = { "motif-repertoire": [setIdAt(NIGHT - 30 * DAY)] };
  assert.match(await month.stops(), /which is the id of none of its copies/);
  const clients = await after(lose.clients);
  clients.passOver = { fermata: ["20261227T084100Z"] };
  assert.match(await clients.passes(), /fermata: its clients store stays empty: passed-over\.json lists 20261227T084100Z/);
});

test("security: given a loss, or a newer copy, that came after the approval, then production stops", async () => {
  const w = await after();
  await w.approve();
  assert.deepEqual(w.approved, {});
  w.loseWorker("fermata");
  assert.match(await w.stops(), /fermata: its Worker is gone while its data is there, and the approved plan named no copy for fermata, and this run would use the one from 2026-12-27 08:41 UTC \(20261227T084136Z\)\. Run the deploy workflow again for a new plan\./);
  const v = await after(lose.repertoire);
  await v.approve();
  await v.copy("motif-repertoire", -1, FULL["motif-repertoire"], { resources: { d1: "repertoire-1" } });
  assert.match(await v.stops(), /named the copy of motif-repertoire from 2026-12-27 08:41 UTC \(20261227T084136Z\)\. The one from 2026-12-28 08:41 UTC \(20261228T084136Z\) isn't used without a new approval/);
});

test("security: given a restore that stopped, then the same approval finishes it, and one that named another copy or none doesn't", async () => {
  const w = await after(lose.repertoire);
  await w.approve();
  await stopAt(w, 2);
  const named = w.approved;
  for (const [approved, said] of [[{}, /named no copy for motif-repertoire/], [{ "motif-repertoire": BEFORE }, /named the copy of motif-repertoire from 2026-12-26 08:41 UTC \(20261226T084136Z\)\. The one from 2026-12-27/]]) {
    w.approved = approved;
    assert.match(await w.stops(), /motif-repertoire: a restore isn't finished, and the approved plan/);
    assert.match(await w.stops(), said);
  }
  w.approved = named;
  w.passOver = { "motif-repertoire": [LAST] };
  assert.match(await w.stops(), /its restore marker names the copy of 2026-12-27 08:41 UTC \(20261227T084136Z\), which can't be used: passed-over\.json lists it/);
  w.passOver = undefined;
  await w.passes();
  const again = await after(lose.repertoire);
  await again.approve();
  await stopAt(again, 2);
  await again.approve();
  assert.deepEqual(again.approved, { "motif-repertoire": LAST }, "a new plan names the copy the marker holds");
  await again.passes();
});

test("given only Fermata's client registrations lost, then its Worker keeps the keys it has, also after a stop; if the Worker is lost too by then, it gets the old ones", async () => {
  const count = async () => {
    const w = await after(lose.clients);
    await w.deploy();
    return w.seen.writes.findIndex((x) => /^fermata deploy/.test(x));
  };
  const until = await count();
  assert.ok(until > 2);
  for (const n of [undefined, 1, 2, until]) {
    const w = await after(lose.clients);
    w.held.set("fermata", { ...w.held.get("fermata"), OWNER_TOTP_KEY: "replaced since" });
    if (n !== undefined) await stopAt(w, n);
    const lines = await w.passes();
    assert.equal(w.held.get("fermata").OWNER_TOTP_KEY, "replaced since");
    assert.doesNotMatch(lines, /given back|keys come from that copy|own keys go back/);
    assert.equal(w.kv.get("clients-2").size, w.kv.get("clients-1").size);
    assert.equal(w.marker("fermata"), null);
  }
  const w = await after(lose.clients);
  await stopAt(w, 2);
  w.loseWorker("fermata");
  await w.passes();
  for (const [name, value] of Object.entries(OLD.fermata)) assert.equal(w.held.get("fermata")[name], value);
});

test("given Fermata's client registrations lost and a copy that wasn't approved, then they stay lost, and the deploy goes on", async () => {
  const w = await after(lose.clients);
  w.approved = {};
  assert.match(await w.passes(), /fermata: its clients store stays empty: the approved plan named no copy for fermata/);
  assert.equal(w.kv.get("clients-2").size, 0);
});

test("security: given those registrations altered in the copy, then the plan already says that they can't come back", async () => {
  const w = await after(lose.clients);
  alter(w, LAST, "fermata", 1, "clients");
  const { lines } = await w.approve();
  assert.match(lines.join("\n"), /fermata: its clients store is new and empty, and the copy from 2026-12-27 08:41 UTC \(20261227T084136Z\) can't fill it: its clients part was altered/);
  assert.deepEqual(w.approved, {});
});

test("given a held Worker with a restore under way, then its marker waits, though the plan, which doesn't look at held Workers, named no copy for it", async () => {
  const w = await after((v) => v.loseWorker("motif-fugue"));
  await stopAt(w, 1);
  [w.components, w.prepared, w.approved] = [w.components.filter((c) => c !== "motif-fugue"), ["motif-fugue"], {}];
  assert.match(await w.passes(), /motif-fugue: a restore waits for its Worker/);
});

test("given a store is loaded beside a Worker that is there, then the plan says that its keys go back too", async () => {
  const w = await after(lose.posts);
  w.held.set("motif-fugue", { ...w.held.get("motif-fugue"), FUGUE_INDEX_SIGNING_KEY: signingKey("another") });
  const { lines } = await w.approve();
  assert.match(lines.join("\n"), /^motif-fugue: its Worker's own keys go back to the ones in that copy, so one that was replaced since is undone: FUGUE_INDEX_SIGNING_KEY$/m);
  await w.passes();
  assert.equal(w.held.get("motif-fugue").FUGUE_INDEX_SIGNING_KEY, OLD["motif-fugue"].FUGUE_INDEX_SIGNING_KEY);
});

test("security: given Fermata's database lost, then its part isn't even read, since no deploy can load it", async () => {
  const w = await after((v) => v.database("fermata", "fermata-2", null));
  const read = [];
  const real = w.api.r2Get;
  w.api.r2Get = (name, key) => (read.push(key), real(name, key));
  assert.match(await w.stops(), /No deploy can load it before OPS-0005's PR 7/);
  assert.ok(read.length > 0);
  assert.ok(!read.includes(partPath(LAST, "fermata", 0, "d1")));
});

test("given a KV that lists a restore marker and answers that there is none, then it is asked again, and the run stops while that stays so", async () => {
  const w = await after((v) => v.newKv("motif-tonic", "tonic-2"));
  await w.approve();
  await stopAt(w, 2);
  // Its Worker is bound to it and whole by now, as when an earlier run took the old answer for none.
  w.bound.set("motif-tonic", [{ type: "kv_namespace", name: "PROFILE", resource: "tonic-2" }]);
  w.seen.waits = [];
  w.answers = [null, null];
  assert.match(await w.stops(), /motif-tonic: its restore can't go on: its restore marker can't be read/);
  assert.deepEqual(w.seen.waits, [65_000]);
});

test("security: given what production-plan passes on, then it reads back, holds no digit and no hex letter, and anything else is refused", () => {
  const text = copiesOutput([{ component: "fermata", set: LAST }, { component: "motif-fugue", set: BEFORE }]);
  assert.match(text, /^[g-v]+$/);
  assert.deepEqual(approvedCopies(text), { fermata: LAST, "motif-fugue": BEFORE });
  assert.match(copiesOutput([]), /^[g-v]+$/);
  assert.deepEqual(approvedCopies(copiesOutput([])), {});
  for (const bad of [undefined, "", "{}", text.slice(0, -2), `${text}x`, copiesOutput([{ component: "fermata", set: 1 }])]) assert.throws(() => approvedCopies(bad), /no list from production-plan of the copies it named/);
});

test("given the list of copies to pass over, then it names environments, components and sets that can exist", () => {
  assert.deepEqual(Object.keys(PASSED_OVER).toSorted(), ["production", "staging"]);
  for (const listed of Object.values(PASSED_OVER)) {
    for (const [component, sets] of Object.entries(listed)) {
      assert.ok(DECLARATIONS.some((d) => d.component === component), component);
      for (const set of sets) assert.notEqual(setTime(set), null, set);
    }
  }
});

test("given a job whose own key opens nothing, then no approval makes it use a copy", async () => {
  const w = await after(lose.repertoire);
  await w.approve();
  w.openers = openersOf({ recoveryKey: stored(newIdentity()), recipients: JSON.stringify([recipientEntry("owner", newIdentity())]) });
  assert.match(await w.stops(), /it is sealed to no recovery key this job may use/);
});
