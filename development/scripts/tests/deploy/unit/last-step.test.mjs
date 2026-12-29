// OPS-0005 PR 7: Fermata's lost database comes back from a copy, and what the
// copy is too old to know is done again before the Worker is deployed. Each
// case goes through deployWorkers (losses-world.mjs), with Fermata's real
// migrations, a safety log written as Fermata writes it, and sealed copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startingSecretFingerprint, whatIsLeft } from "../../../backup/lib/last-step.mjs";
import { partPath, setIdAt } from "../../../../../edge/packages/backup/src/index.ts";
import { deployFingerprint, ownerTotpSealKeyFrom, unsealOwnerTotp } from "../../../../../edge/workers/fermata/src/shell/owner_grant/sealed.ts";
import { base32Decode } from "../../../deploy/lib/generated.mjs";
import { DAY, FERMATA, FULL, NIGHT, OLD, OWNER_SUBJECT, SHA, TOTP, world } from "./losses-world.mjs";

const HOUR = 3600;
const LAST = setIdAt(NIGHT);
const subject = (c) => c.repeat(42) + "A";
const [LEAVER, STAYER] = [subject("l"), subject("s")];
const id = (c) => c.repeat(32);
const PRESENT = startingSecretFingerprint(TOTP);
const RESET_SINCE = startingSecretFingerprint("B".repeat(32));

const person = (who, at) => `INSERT INTO subjects VALUES ('${who}', '${who.slice(0, 5)}@example.net', ${at})`;
const enrolled = (e, at, fp = PRESENT) => `
  UPDATE owner_totp_enrolments SET replaced_at = ${at} WHERE confirmed_at IS NOT NULL AND replaced_at IS NULL;
  INSERT INTO owner_totp_enrolments (enrolment_id, owner_subject, session_ref, began_with, sealed, iv, replaces_fp, created_at) VALUES ('${e}', '${OWNER_SUBJECT}', '${"5".repeat(64)}', 'totp', '${"b".repeat(48)}', '${"c".repeat(16)}', '${fp}', ${at});
  UPDATE owner_totp_enrolments SET confirmed_at = ${at} WHERE enrolment_id = '${e}'`;
const madeCodes = (set, at) => `
  UPDATE owner_backup_sets SET replaced_at = ${at} WHERE replaced_at IS NULL;
  INSERT INTO owner_backup_sets (set_id, owner_subject, created_at) VALUES ('${set}', '${OWNER_SUBJECT}', ${at});
  INSERT INTO owner_backup_codes (code_hash, set_id) VALUES ('${set}${set}', '${set}'), ('${set}${"0".repeat(32)}', '${set}')`;
const pressed = (...states) => states.map((s) => `INSERT INTO lockdown_events (state, via) VALUES ('${s}', 'web')`).join(";");
/** Two people, the Owner with an authenticator and codes, and a connection, all from well before the copy. */
const START = [person(OWNER_SUBJECT, NIGHT - 80 * DAY), person(LEAVER, NIGHT - 9 * DAY), person(STAYER, NIGHT - 9 * DAY), enrolled(id("1"), NIGHT - 5 * DAY), madeCodes(id("2"), NIGHT - 5 * DAY), `INSERT INTO audit_log (event, subject_id, grant_id) VALUES ('granted', '${STAYER}', 'g1')`];

const was = {
  authenticator: (e, at, replacesFp = PRESENT) => ({ kind: "authenticator", at, id: e, replacesFp }),
  forgotten: (who, at) => ({ kind: "forgotten", at, id: `f-${at}`, subject: who }),
  codes: (set, at) => ({ kind: "backup-set", at, id: set }),
  spent: (guess, at) => ({ kind: "backup-spent", at, id: guess }),
  lockdown: (state, at, n = 1) => ({ kind: "lockdown", at, id: String(n), state }),
};
const logged = (...facts) => (w) => facts.forEach((f) => w.log(f));

/** Fermata as START and `rows` leave it, with `before` in its log, copied for two nights; then its database is lost, and `since` happened. */
async function lost({ rows = [], before = [], start = START, since = () => {} } = {}) {
  const w = world();
  w.database("fermata", "fermata-1", [...start, ...rows].join(";"));
  for (const f of [was.authenticator(id("1"), NIGHT - 5 * DAY), was.codes(id("2"), NIGHT - 5 * DAY), ...before]) w.log(f);
  await w.nights(1, 0);
  w.database("fermata", "fermata-2", null);
  since(w);
  return w;
}
const all = (w, sql) => w.d1.get(w.ids.fermata).prepare(sql).all().map((r) => ({ ...r }));
/** What someone could still use of the restored database. */
const state = (w) => {
  const live = all(w, "SELECT enrolment_id, replaces_fp, sealed, iv FROM owner_totp_enrolments WHERE confirmed_at IS NOT NULL AND replaced_at IS NULL");
  return {
    people: all(w, "SELECT subject_id FROM subjects ORDER BY subject_id").map((r) => r.subject_id),
    authenticator: live.length === 0 ? "none" : live[0].enrolment_id === id("1") ? "the copy's" : live[0].sealed === "A".repeat(48) && live[0].replaces_fp === PRESENT ? "closed" : "another",
    codes: all(w, "SELECT set_id FROM owner_backup_sets WHERE replaced_at IS NULL").length > 0,
    lockdown: all(w, "SELECT state FROM lockdown_events ORDER BY id").map((r) => r.state).join(" "),
  };
};
const EVERYONE = [OWNER_SUBJECT, LEAVER, STAYER].toSorted();
const UNCHANGED = { people: EVERYONE, authenticator: "the copy's", codes: true, lockdown: "on" };
const WORST = { people: EVERYONE, authenticator: "closed", codes: false, lockdown: "on" };
const restored = async (over) => {
  const w = await lost(over);
  const lines = await w.passes();
  assert.equal(w.marker("fermata"), null);
  assert.equal(w.tags.get("fermata"), SHA);
  return { w, lines, state: state(w) };
};
const stopAt = async (w, n, why = /the run stopped here/) => {
  w.stopBefore = n;
  await assert.rejects(w.deploy(), why);
  w.stopBefore = Infinity;
};

test("given Fermata's database lost and nothing changed since the copy, then everything in it is back, its Worker has its old keys, and every connection from before has ended", async () => {
  const { w, lines, state: now } = await restored();
  assert.deepEqual(now, UNCHANGED);
  assert.match(lines, /^fermata: its d1 store is lost: a new, empty one is in its place; 40 rows come back from the copy of 2026-12-27 08:41 UTC/m);
  for (const [k, v] of Object.entries(OLD.fermata)) assert.equal(w.held.get("fermata")[k], v);
  // Fermata refuses a Grant made at or before the newest `on` row (D-360).
  assert.deepEqual(all(w, "SELECT 1 AS ended FROM audit_log WHERE event = 'granted' AND at <= (SELECT max(at) FROM lockdown_events WHERE state = 'on')"), [{ ended: 1 }]);
  assert.deepEqual(all(w, "SELECT event, subject_id FROM audit_log WHERE event LIKE 'lockdown%' ORDER BY id"), [{ event: "lockdown_on", subject_id: OWNER_SUBJECT }]);
  assert.match(await w.passes(), /no store and no Worker with data was lost/);
});

test("security: given someone who used Forget me since the copy, then they don't come back; one who came back before the copy, or after leaving, stays", async () => {
  const back = subject("b");
  const cases = [
    ["after the copy", { since: logged(was.forgotten(LEAVER, NIGHT + HOUR)) }, [OWNER_SUBJECT, STAYER]],
    ["written just before the copy, whose database still had them", { before: [was.forgotten(LEAVER, NIGHT - 60)] }, [OWNER_SUBJECT, STAYER]],
    ["left and came back before the copy", { rows: [person(back, NIGHT - 30)], before: [was.forgotten(back, NIGHT - 60)] }, [...EVERYONE, back]],
    ["left long before the copy", { before: [was.forgotten(LEAVER, NIGHT - DAY)] }, EVERYONE],
  ];
  for (const [what, over, people] of cases) {
    const { w, state: now } = await restored(over);
    assert.deepEqual(now, { ...UNCHANGED, people: people.toSorted() }, what);
    assert.equal(all(w, "SELECT 1 FROM audit_log WHERE event = 'forgotten'").length, people.length < 3 ? 1 : 0, what);
  }
});

test("security: given very many people who used Forget me since the copy, then every one of them is removed", async () => {
  const many = Array.from({ length: 230 }, (_, i) => `${String(i).padStart(4, "0")}${"m".repeat(38)}A`);
  const { state: now } = await restored({ rows: many.map((who) => person(who, NIGHT - DAY)), since: logged(...many.map((who, i) => was.forgotten(who, NIGHT + HOUR + i))) });
  assert.deepEqual(now, UNCHANGED);
});

test("security: given a new entry in the log of which Cloudflare doesn't say when it came, then it counts", async () => {
  const f = was.authenticator(id("3"), NIGHT + HOUR);
  const { state: now } = await restored({ since: (w) => (w.log(f), w.r2.get(FERMATA).arrived.delete(`log/authenticator/${f.id}.json`)) });
  assert.deepEqual(now, { ...UNCHANGED, authenticator: "closed" });
});

test("security: given the authenticator was changed since the copy, then the old one doesn't come back and Fermata can't fall back to the starting secret, whether or not the copy had one", async () => {
  const none = START.filter((x) => !x.includes("owner_totp"));
  for (const start of [START, none]) {
    const { w, lines, state: now } = await restored({ start, since: logged(was.authenticator(id("3"), NIGHT + HOUR)) });
    assert.deepEqual(now, { ...UNCHANGED, authenticator: "closed" });
    assert.match(lines, /^fermata: the authenticator was changed since the copy, so the one in the copy doesn't work\. Set up the authenticator again with the bootstrap's reset\. See development\/runbooks\/restore\.md$/m);
    assert.ok(all(w, "SELECT replaced_at FROM owner_totp_enrolments WHERE replaced_at IS NOT NULL").every((r) => r.replaced_at > NIGHT));
    const [row] = all(w, "SELECT * FROM owner_totp_enrolments WHERE replaced_at IS NULL");
    const key = await ownerTotpSealKeyFrom({ OWNER_TOTP_KEY: Buffer.alloc(32, 7).toString("base64url") });
    assert.equal(await unsealOwnerTotp(key, row, { owner: OWNER_SUBJECT, enrolmentId: row.enrolment_id }), null);
  }
});

test("security: given an authenticator change that the copy has, or one from before the starting secret was reset, then nothing is closed", async () => {
  const known = { rows: [enrolled(id("3"), NIGHT - 60)], before: [was.authenticator(id("3"), NIGHT - 60)] };
  assert.equal((await restored(known)).state.authenticator, "another");
  // Begun before the copy and confirmed after it: the copy doesn't know that it took over.
  const pending = enrolled(id("3"), NIGHT - 60).split(";")[1];
  assert.equal((await restored({ rows: [pending], since: logged(was.authenticator(id("3"), NIGHT + HOUR)) })).state.authenticator, "closed");
  assert.deepEqual((await restored({ since: logged(was.authenticator(id("3"), NIGHT + HOUR, RESET_SINCE)) })).state, UNCHANGED);
});

test("security: given backup codes made or spent since the copy, then none of the copy's works; ones the copy knows as spent change nothing", async () => {
  for (const f of [was.codes(id("4"), NIGHT + HOUR), was.spent(id("5"), NIGHT + HOUR)]) {
    const { w, lines, state: now } = await restored({ since: logged(f) });
    assert.deepEqual(now, { ...UNCHANGED, codes: false });
    assert.ok(all(w, "SELECT replaced_at FROM owner_backup_sets").every((r) => r.replaced_at > NIGHT));
    assert.match(lines, /^fermata: backup codes were made or used since the copy, so none of the copy's work\. Make new ones/m);
  }
  const spent = `UPDATE owner_backup_codes SET spent_at = ${NIGHT - 60}, spent_by = '${id("5")}' WHERE code_hash = '${id("2")}${id("2")}'`;
  assert.deepEqual((await restored({ rows: [spent], before: [was.spent(id("5"), NIGHT - 60)] })).state, UNCHANGED);
  const both = await restored({ since: logged(was.codes(id("4"), NIGHT + HOUR), was.authenticator(id("3"), NIGHT + HOUR)) });
  assert.deepEqual(both.state, { ...UNCHANGED, codes: false, authenticator: "closed" });
  assert.match(both.lines, /and neither does any backup code\. Set up the authenticator again with the bootstrap's reset, make new backup codes\. See/);
});

test("security: given a restored database, then Lockdown is on until the Owner turns it off, whatever the copy and the log say of it, since the log can lack the last press", async () => {
  const [on, off] = [was.lockdown("on", NIGHT - HOUR), was.lockdown("off", NIGHT - HOUR + 5, 2)];
  const cases = [
    ["never pressed, as far as anything says", {}, "on"],
    ["on in the copy", { rows: [pressed("on")], before: [on] }, "on"],
    ["on in the copy, cleared since", { rows: [pressed("on")], before: [on], since: logged(was.lockdown("off", NIGHT + HOUR, 2)) }, "on"],
    ["pressed since", { since: logged(was.lockdown("on", NIGHT + HOUR)) }, "on"],
    ["off in both", { rows: [pressed("on", "off")], before: [on, off] }, "on off on"],
  ];
  for (const [what, over, lockdown] of cases) {
    const { lines, state: now } = await restored(over);
    assert.deepEqual(now, { ...UNCHANGED, lockdown }, what);
    assert.match(lines, /^fermata: .* Lockdown was turned on, and stays on until the Owner turns it off$/m);
  }
});

test("security: given a safety log that can't say what happened since the copy, then the authenticator and every backup code stop working, Lockdown stays on, and the run says what the Owner has to do", async () => {
  const key = `log/authenticator/${id("1")}.json`;
  const cases = [
    ["the bucket is gone", (w) => w.r2.delete(FERMATA), "it isn't there"],
    ["the bucket is new and empty", (w) => w.r2.set(FERMATA, { madeAt: NIGHT + HOUR, keys: new Map() }), "it was made again after the copy"],
    ["it was put back from the copy", (w) => w.r2.get(FERMATA).keys.forEach((_, k) => w.r2.get(FERMATA).arrived.set(k, NIGHT + 2 * HOUR)), "it was itself put back after the copy"],
    ["Cloudflare doesn't say when an entry came", (w) => w.r2.get(FERMATA).arrived.delete(key), "it was itself put back after the copy"],
    ["it was emptied", (w) => w.r2.get(FERMATA).keys.clear(), "it lost entries that the copy has"],
    ["one entry is missing", (w) => w.r2.get(FERMATA).keys.delete(key), "it lost entries that the copy has"],
    ...["{}", "not JSON", JSON.stringify({ v: 2, ...was.codes(id("4"), NIGHT + HOUR) }), JSON.stringify({ v: 1, ...was.codes(id("5"), NIGHT + HOUR) }), JSON.stringify({ v: 1, ...was.codes(id("4"), "soon") })].map((text) => ["it has something else in it", (w) => (w.log(was.codes(id("4"), NIGHT + HOUR)), w.r2.get(FERMATA).keys.set(`log/backup-set/${id("4")}.json`, text)), "it has an entry that can't be read"]),
    ["an entry names nobody", logged({ kind: "forgotten", at: NIGHT + HOUR, id: "f", subject: "robin" }), "it has an entry that can't be read"],
    ["the copy is older than the log's entries last", (w) => (w.now = NIGHT + 89 * DAY), "the copy is older than anything it keeps"],
  ];
  for (const [what, since, why] of cases) {
    const { lines, state: now } = await restored({ since });
    assert.deepEqual(now, WORST, what);
    assert.ok(lines.includes(`fermata: its safety log can't tell what else changed since the copy: ${why}. So the authenticator and every backup code stopped working, and someone who used Forget me since may be back. Set up the authenticator again with the bootstrap's reset, make new backup codes, and only then turn Lockdown off. See development/runbooks/restore.md`), `${what}: ${lines}`);
  }
});

test("security: given a log that can't tell everything, then whoever it does say was forgotten is still removed", async () => {
  const { state: now } = await restored({ since: (w) => (w.log(was.forgotten(LEAVER, NIGHT + HOUR)), w.r2.get(FERMATA).keys.delete(`log/backup-set/${id("2")}.json`)) });
  assert.deepEqual(now, { ...WORST, people: [OWNER_SUBJECT, STAYER].toSorted() });
});

test("security: given a copy without the safety log's part, which was too large for it, then the log can't be relied on", async () => {
  const w = await lost();
  await w.copy("fermata", 0, { d1: FULL.fermata.d1, clients: FULL.fermata.clients }, { tooLarge: ["safety"], resources: { d1: "fermata-1" } });
  assert.match(await w.passes(), /can't tell what else changed since the copy: the copy doesn't hold it as it stood then/);
  assert.deepEqual(state(w), WORST);
});

test("given entries of the copy's log that have expired since, then the log can still be relied on", async () => {
  const old = was.codes(id("7"), NIGHT - 88 * DAY);
  const { state: now } = await restored({ before: [old], since: (w) => ((w.now = NIGHT + 3 * DAY), w.r2.get(FERMATA).keys.delete(`log/backup-set/${id("7")}.json`)) });
  assert.deepEqual(now, UNCHANGED);
});

test("security: given the safety log can't be read just now, then the run stops before any Worker is deployed, with the marker in place, and the next one finishes", async () => {
  const w = await lost({ since: logged(was.lockdown("on", NIGHT + HOUR)) });
  const real = w.api.r2Objects;
  w.api.r2Objects = async (name, prefix) => {
    if (name === FERMATA) throw new Error("Cloudflare answered 503");
    return real(name, prefix);
  };
  await assert.rejects(w.deploy(), /^Error: fermata: its data is loaded from the copy of 2026-12-27 08:41 UTC \(20261227T084136Z\), and what changed since that copy couldn't be done again: Cloudflare answered 503\. Its marker is in place and no Worker was deployed; run the deploy again/);
  assert.ok(!w.seen.writes.some((x) => / deploy| secret/.test(x)));
  assert.equal(w.marker("fermata").stage, "loaded");
  w.api.r2Objects = real;
  assert.match(await w.passes(), /^fermata: goes on with the restore from the copy of .*\. fermata: after that and before its Worker is deployed, what its safety log says/m);
  assert.deepEqual(state(w), { ...UNCHANGED, lockdown: "on" });
});

test("security: given a restore that stops before any one of its changes, when the deploy runs again, then the last step has been done in full, and never after a Worker is deployed", async () => {
  const since = logged(was.forgotten(LEAVER, NIGHT + HOUR), was.authenticator(id("3"), NIGHT + HOUR), was.spent(id("5"), NIGHT + HOUR), was.lockdown("on", NIGHT + HOUR));
  const whole = await lost({ since });
  await whole.passes();
  const want = { people: [OWNER_SUBJECT, STAYER].toSorted(), authenticator: "closed", codes: false, lockdown: "on" };
  assert.deepEqual(state(whole), want);
  const { writes } = whole.seen;
  const settled = writes.findLastIndex((x) => /^d1 UPDATE restore_marker/.test(x));
  assert.ok(settled > writes.findIndex((x) => x.includes("INSERT INTO lockdown_events") && x.includes("audit_log")) && settled < writes.findIndex((x) => / deploy| secret/.test(x)));
  for (let n = 0; n < writes.length; n += 1) {
    const w = await lost({ since });
    await stopAt(w, n);
    await w.deploy();
    assert.deepEqual([state(w), w.marker("fermata")], [want, null], `stopped before ${n} (${writes[n]})`);
    assert.equal(all(w, "SELECT 1 FROM audit_log WHERE event = 'forgotten'").length, 1);
  }
});

test("security: given statements of the last step that Cloudflare took only in part, then the next run does the rest", async () => {
  const since = logged(was.forgotten(LEAVER, NIGHT + HOUR), was.authenticator(id("3"), NIGHT + HOUR), was.codes(id("4"), NIGHT + HOUR));
  for (let part = 1; part < 7; part += 1) {
    const w = await lost({ since });
    const real = w.api.d1Batch;
    w.api.d1Batch = async (db, list) => {
      if (!list.some(([sql]) => sql.startsWith("DELETE FROM subjects"))) return real(db, list);
      await real(db, list.slice(0, part));
      throw new Error("the connection broke");
    };
    await assert.rejects(w.deploy(), /the connection broke/);
    w.api.d1Batch = real;
    await w.deploy();
    assert.deepEqual(state(w), { people: [OWNER_SUBJECT, STAYER].toSorted(), authenticator: "closed", codes: false, lockdown: "on" }, `after ${part}`);
  }
});

test("security: given a run that stopped after Fermata's Worker was deployed, when the Owner has cleared Lockdown and enrolled since, then the next run changes none of it", async () => {
  const w = await lost({ since: (v) => v.r2.delete(FERMATA) });
  const whole = await lost({ since: (v) => v.r2.delete(FERMATA) });
  await whole.passes();
  await stopAt(w, whole.seen.writes.findIndex((x) => /^d1 DROP TABLE/.test(x)));
  assert.equal(w.marker("fermata").stage, "settled");
  const later = Math.floor(Date.now() / 1000) + 5;
  w.d1.get("fermata-2").exec(`${pressed("off")}; ${enrolled(id("8"), later)}; ${madeCodes(id("9"), later)}`);
  const said = await w.passes();
  assert.doesNotMatch(said, /after that and before its Worker is deployed/);
  // Said again, since the marker still holds it.
  assert.match(said, /^fermata: its safety log can't tell what else changed since the copy: it isn't there\. .* only then turn Lockdown off\. See/m);
  assert.deepEqual(state(w), { people: EVERYONE, authenticator: "another", codes: true, lockdown: "on off" });
});

test("security: given a deploy that fails at any point after the last step, a later Worker's included, then what is left for the Owner has been said, at the end of that run's log or by the next run", async () => {
  const since = (v) => (v.log(was.forgotten(LEAVER, NIGHT + HOUR)), v.r2.delete(FERMATA));
  const whole = await lost({ since });
  const lines = await whole.passes();
  const left = whatIsLeft({ gone: "missing", authenticator: true, backupCodes: true });
  assert.equal(left.length, 2);
  for (const l of left) assert.equal(lines.split("\n").filter((x) => x === l).length, 1);
  assert.deepEqual(whole.seen.said, left);
  const { writes } = whole.seen;
  const settled = writes.findLastIndex((x) => /^d1 UPDATE restore_marker/.test(x));
  const removed = writes.findIndex((x) => /^d1 DROP TABLE restore_marker/.test(x));
  assert.ok(settled < removed && writes.slice(removed).some((x) => / deploy/.test(x)), "a Worker is deployed after the marker is gone");
  for (let n = settled; n < writes.length; n += 1) {
    const w = await lost({ since });
    await stopAt(w, n);
    // Once when it was done, and again beside the error.
    assert.deepEqual(w.seen.said, n === settled ? [] : [...left, ...left], `stopped before ${n} (${writes[n]})`);
    const next = (await w.deploy()).lines;
    assert.deepEqual(next.filter((l) => left.includes(l)), n <= removed ? left : [], `the run after ${n} (${writes[n]})`);
  }
});

test("given no other place to say it, then what is left for the Owner goes to the run's log, before the first Worker is deployed", async (t) => {
  const w = await lost();
  const log = t.mock.method(console, "log", () => assert.ok(!w.seen.writes.some((x) => / deploy| secret/.test(x))));
  w.say = undefined;
  const { lines } = await w.deploy();
  const left = lines.filter((l) => l.startsWith("fermata: whoever its safety log says used Forget me since the copy was removed again"));
  assert.equal(left.length, 1);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), left.map((l) => [`workers: ${l}`]));
});

test("security: given the plan before an approval, then it names the copy and what the last step does, reads nothing it can't open, and the job then loads that copy", async () => {
  const w = await lost();
  const { lines, problems, named } = await w.approve();
  assert.deepEqual([problems, named], [[], [{ component: "fermata", set: LAST }]]);
  assert.match(lines.join("\n"), /its d1 store is lost: .* come back from the copy of 2026-12-27 08:41 UTC .*\nfermata: after that and before its Worker is deployed, what its safety log says happened since the copy is done again: whoever used Forget me is removed/);
  await w.passes();
  assert.deepEqual(state(w), UNCHANGED);
});

test("security: given the safety log's part of the newest copy was altered, then an older copy is used, and the log counts from that one", async () => {
  for (const seen of [async () => {}, (w) => w.approve()]) {
    // The older copy was made before this, and the newest one after it.
    const w = await lost({ since: logged(was.forgotten(LEAVER, NIGHT - HOUR)) });
    const path = partPath(LAST, "fermata", 2, "safety");
    w.files.set(path, w.files.get(path).map((b) => b ^ 1));
    await seen(w);
    assert.match(await w.passes(), /come back from the copy of 2026-12-26 .*its safety part was altered/);
    assert.deepEqual(state(w).people, [OWNER_SUBJECT, STAYER].toSorted());
  }
});

test("security: given what a run says of the last step, then no line names or counts anyone, and none holds a secret", async () => {
  const { lines } = await restored({ since: logged(was.forgotten(LEAVER, NIGHT + HOUR), was.authenticator(id("3"), NIGHT + HOUR)) });
  for (const hidden of [LEAVER, STAYER, OWNER_SUBJECT, id("3"), id("1"), PRESENT, TOTP, "example.net"]) assert.ok(!lines.includes(hidden));
  assert.match(lines, /^fermata: whoever its safety log says used Forget me since the copy was removed again/m);
});

test("security: given a marker that someone wrote into the database, then none of its text reaches the log", () => {
  for (const found of [undefined, null, "planted", { gone: "planted" }, { gone: "constructor", backupCodes: "planted" }, { gone: ["missing", "planted"], authenticator: "planted" }]) assert.doesNotMatch(whatIsLeft(found).join("\n"), /planted|native|undefined/);
});

test("given a starting secret, then its fingerprint here is the one Fermata stores", async () => {
  for (const s of [TOTP, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"]) assert.equal(startingSecretFingerprint(s), await deployFingerprint(new Uint8Array(base32Decode(s))));
});
