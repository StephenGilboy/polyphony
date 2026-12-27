// The restore drill's rules that need no built Worker. The whole rehearsal,
// a made-up site copied and restored, runs in
// edge/workers/backup/test/node/restore-drill.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { recoveryKeyProblem, stopwatch, wordsOf } from "../../../backup/drill/drill.mjs";
import { rehearsalSettings } from "../../../backup/drill/rehearsal.mjs";
import { migrate, statementsOf } from "../../../backup/drill/restore.mjs";
import { openTerminal } from "../../../backup/drill/terminal.mjs";
import { DECLARATIONS } from "../../../backup/lib/copies.mjs";
import { VERIFYING_KEYS, newIdentity } from "../../../backup/lib/recovery-keys.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
/** The few calls of a D1 binding that a migration makes. */
const d1Over = (db) => {
  const statement = (sql, params = []) => ({ bind: (...p) => statement(sql, p), run: async () => db.prepare(sql).run(...params), all: async () => ({ results: db.prepare(sql).all(...params) }) });
  return { prepare: (sql) => statement(sql), batch: async (all) => Promise.all(all.map((s) => s.run())) };
};
const schemaOf = (db) => db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY rowid").all();

test("given each component's migrations, when they are split into statements, then they make the same database as the whole files", () => {
  const withD1 = DECLARATIONS.filter((d) => d.stores.some((s) => s.kind === "d1"));
  assert.equal(withD1.length, 3);
  for (const { component } of withD1) {
    const [whole, split] = [new DatabaseSync(":memory:"), new DatabaseSync(":memory:")];
    for (const f of readdirSync(join(REPO, `edge/workers/${component}/migrations`)).toSorted()) {
      const sql = readFileSync(join(REPO, `edge/workers/${component}/migrations`, f), "utf8");
      whole.exec(sql);
      for (const s of statementsOf(sql)) split.prepare(s).run();
    }
    const plain = (rows) => rows.map((r) => ({ ...r, sql: r.sql?.replace(/--[^\n]*/g, "").replace(/\s+/g, " ") }));
    assert.deepEqual(plain(schemaOf(split)), plain(schemaOf(whole)), component);
  }
});

test("given a copy from before the newest migration, when it is migrated, then only that one runs, and is recorded", async () => {
  const every = readdirSync(join(REPO, "edge/workers/motif-repertoire/migrations")).toSorted();
  const db = new DatabaseSync(":memory:");
  const d1 = d1Over(db);
  for (const f of every.slice(0, -1)) db.exec(readFileSync(join(REPO, "edge/workers/motif-repertoire/migrations", f), "utf8"));
  assert.deepEqual(await migrate(d1Over(new DatabaseSync(":memory:")), "motif-repertoire"), every, "an empty database gets them all");
  db.exec("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)");
  for (const f of every.slice(0, -1)) db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(f);
  assert.deepEqual(await migrate(d1, "motif-repertoire"), every.slice(-1));
  assert.deepEqual(await migrate(d1, "motif-repertoire"), []);
});

test("security: given a key that isn't the environment's present recovery key, then it is refused, and the refusal never quotes it", () => {
  const { vars, recoveryKey } = rehearsalSettings("production");
  const keys = vars[VERIFYING_KEYS];
  assert.equal(recoveryKeyProblem("production", recoveryKey, keys), null);
  for (const [environment, key] of [["production", newIdentity()], ["staging", recoveryKey], ["production", recoveryKey.slice(0, -1)], ["production", ""]]) {
    const problem = recoveryKeyProblem(environment, key, keys);
    assert.match(problem, /recovery key/);
    if (key !== "") assert.ok(!problem.includes(key));
  }
});

test("security: given the real drill, when its input isn't a terminal or an option is unknown, then nothing starts", () => {
  const script = join(REPO, "development/scripts/backup/restore-drill.mjs");
  const r = spawnSync(process.execPath, [script, "--key=x"], { encoding: "utf8", input: "" });
  assert.equal(r.status, 2);
  assert.equal(r.stderr, "Stopped: usage: restore-drill.mjs [--rehearse | --check | --try-paste]\n");
  const piped = spawnSync(process.execPath, [script], { encoding: "utf8", input: "a key\n" });
  assert.equal(piped.status, 2);
  assert.match(piped.stderr, /^Stopped: run this in a terminal of your own/);
  assert.equal(piped.stdout, "");
});

test("given two pages that differ only in scripts, markup and spaces, then their words are the same", () => {
  assert.equal(wordsOf('<p class="a">One  <b>two</b></p><script nonce="1">x()</script>'), wordsOf('<p>One <b>two</b></p>\n<script nonce="2">y()</script>'));
  assert.notEqual(wordsOf("<p>One</p>"), wordsOf("<p>Two</p>"));
});

test("given a step and a wait, when both are timed, then the wait is marked as a person's", async () => {
  let now = 0;
  const watch = stopwatch(() => {}, () => now);
  await watch.step("restore", async () => (now += 2000));
  await watch.wait("a key", async () => (now += 60_000));
  assert.deepEqual(watch.steps, [{ name: "restore", seconds: 2, waiting: false }, { name: "a key", seconds: 60, waiting: true }]);
});

test("security: given a paste that is still coming when a question is due, then none of it answers that question", async () => {
  const input = Object.assign(new EventEmitter(), { setRawMode() {}, setEncoding() {}, resume() {}, pause() {} });
  const shown = [];
  const terminal = openTerminal({ input, output: { write: (t) => shown.push(t) }, interrupted() {} });
  const asked = terminal.ask("Key: ");
  for (const part of ["early", " paste", "\r"]) {
    await new Promise((r) => setTimeout(r, 60));
    input.emit("data", part);
  }
  assert.deepEqual(shown, []);
  while (shown.length === 0) await new Promise((r) => setTimeout(r, 10));
  input.emit("data", "right\r");
  assert.equal(await asked, "right");
  assert.deepEqual(shown, ["Key: ", "\n"]);
});
