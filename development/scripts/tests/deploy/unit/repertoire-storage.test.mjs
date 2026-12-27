// REP-0007 PR 2, REP-0010: each environment's root makes Repertoire's D1. The storage check reads what Repertoire's
// migrations make; the seed is the core's own publish path written with the
// Worker's statement list, to staging only, one request a Lesson, before any
// Worker deploys; production gets no seed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { cfApi } from "../../../deploy/lib/cf-api.mjs";
import { componentsFor, deployWorkers } from "../../../deploy/lib/workers.mjs";
import { REPERTOIRE_D1_CHECK, oneLine, runRepertoireD1Check } from "../../../deploy/checks/repertoire-d1.mjs";
import { seedStaging, stagingSeed } from "../../../../live/repertoire/staging-seed/seed.mjs";
import { checkConfig } from "../../../../../edge/packages/repertoire/src/node.ts";
import { recordSql } from "../../../../../edge/workers/motif-repertoire/src/domain/record-sql.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const REPERTOIRE = "motif-repertoire";
const SHA = "a".repeat(40);
const MIGRATIONS = join(REPO, "edge/workers/motif-repertoire/migrations");
const SEED_DIR = join(REPO, "development/live/repertoire/staging-seed");
const migrationText = () => readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort().map((f) => readFileSync(join(MIGRATIONS, f), "utf8")).join("\n");

/** Repertoire's migrations applied to an in-memory SQLite, with an exec as the check calls it and a write as the seed does. */
function sqlite() {
  const db = new DatabaseSync(":memory:");
  db.exec(migrationText());
  const reads = [];
  const exec = async (statements) => {
    reads.push(statements);
    let rows = [];
    for (const s of statements) rows = db.prepare(s).all();
    return { ok: true, rows };
  };
  const write = async (statements) => {
    db.exec("BEGIN");
    for (const [sql, params] of statements) db.prepare(sql).run(...params);
    db.exec("COMMIT");
  };
  // The rowids that mean something: a full-text row's is its Lesson's.
  const rowid = (t) => (t.startsWith("lesson_search") || t === "lessons" ? "rowid AS r, " : "");
  const all = () => Object.fromEntries(["lessons", "links", "lesson_themes", "lesson_search", "lesson_search_public", "curation_log", "proposals"].map((t) => [t, db.prepare(`SELECT ${rowid(t)}* FROM ${t} ORDER BY 1, 2`).all().map((x) => ({ ...x }))]));
  return { db, exec, reads, write, all };
}

const lists = () => ["staging-only.json", "held.json"].map((f) => JSON.parse(readFileSync(join(REPO, "development/scripts/deploy", f), "utf8")));

// Also true with Repertoire back on staging-only.json: a rollback of REP-0010 PR 3 keeps this
// file and production's database (runbooks/deploy.md, "Rolling Repertoire back"). Which state
// the repo is in, workers.test.mjs pins.
test("given the repo, staging deploys Repertoire (so its migrations, storage check and seed run as a deployed Worker's), production deploys it or keeps it staging-only, never holds it, and both roots declare its D1", () => {
  const [list, held] = lists();
  const all = readdirSync(join(REPO, "edge/workers"));
  const staging = componentsFor("staging", all, list, held);
  assert.deepEqual(staging.prepare, []);
  assert.ok(staging.components.includes(REPERTOIRE));
  const production = componentsFor("production", all, list, held);
  assert.deepEqual(production.prepare, []);
  assert.notEqual(production.components.includes(REPERTOIRE), production.stagingOnly.includes(REPERTOIRE));
  assert.ok(!production.held.includes(REPERTOIRE));
  for (const root of ["staging", "production"]) assert.match(readFileSync(join(REPO, `infra/roots/${root}/terraform.tfvars`), "utf8"), /^ {2}repertoire = \{ d1 = true \}$/m, root);
});

test("given Repertoire's migrations, the storage check passes, reads the schema in one SELECT and writes nothing", async () => {
  const { exec, reads } = sqlite();
  assert.deepEqual(await runRepertoireD1Check(exec), []);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].length, 1);
  assert.match(reads[0][0], /^SELECT /);
});

test("given the check's lists, they are exactly what Repertoire's migrations make, each trigger's text included", () => {
  const text = migrationText();
  const pick = (re) => [...text.matchAll(re)].map((m) => m[1]).sort();
  assert.deepEqual([...REPERTOIRE_D1_CHECK.tables].sort(), pick(/^CREATE (?:VIRTUAL )?TABLE ([a-z_]+)/gm));
  assert.deepEqual([...REPERTOIRE_D1_CHECK.indexes].sort(), pick(/^CREATE (?:UNIQUE )?INDEX ([a-z_]+)/gm));
  const triggers = Object.fromEntries([...text.matchAll(/^CREATE TRIGGER ([a-z_]+)[\s\S]*?^END;/gm)].map((m) => [m[1], oneLine(m[0])]));
  assert.deepEqual({ ...REPERTOIRE_D1_CHECK.triggers }, triggers);
  assert.equal(Object.keys(triggers).length, 5);
});

test("security: given a dropped table, index or trigger, or a trigger that no longer refuses, the storage check names it", async () => {
  for (const [sql, want] of [
    ["DROP TABLE links", /table links is missing/],
    ["DROP TABLE lesson_search_public", /table lesson_search_public is missing/],
    ["DROP INDEX links_to", /index links_to is missing/],
    ["DROP TABLE propose_days", /table propose_days is missing/],
    ["DROP TRIGGER proposals_agents_not_approved", /trigger proposals_agents_not_approved is missing/],
    ["DROP TRIGGER proposals_made_by_fixed; CREATE TRIGGER proposals_made_by_fixed BEFORE UPDATE ON proposals BEGIN SELECT 1; END", /trigger proposals_made_by_fixed is not the one the migrations make/],
    ["DROP TRIGGER curation_log_no_delete", /trigger curation_log_no_delete is missing/],
    ["DROP TRIGGER curation_log_no_update; CREATE TRIGGER curation_log_no_update BEFORE UPDATE ON curation_log BEGIN SELECT 1; END", /trigger curation_log_no_update is not the one the migrations make/],
  ]) {
    const { db, exec } = sqlite();
    db.exec(sql);
    assert.match((await runRepertoireD1Check(exec)).join("\n"), want, sql);
  }
  assert.deepEqual(await runRepertoireD1Check(async () => ({ ok: false, rows: [] })), ["reading the schema failed"]);
});

test("given the seed, it is three synthetic Lessons with distinct ids: one public, one the Owner's alone, one superseding another", () => {
  const seed = stagingSeed();
  assert.equal(new Set(seed.map((l) => l.id)).size, 3);
  assert.deepEqual(seed.map((l) => l.indexed.audience), ["public", "owner", "public"]);
  assert.deepEqual(seed.map((l) => l.indexed.supersedes), [[], [], [seed[0].id]]);
  for (const l of seed) {
    const r = JSON.parse(l.record);
    assert.equal(r.synthetic, true, "marked synthetic, so the core refuses it in production");
    assert.equal(r.security_change, false);
    assert.equal(r.state, "published");
  }
  assert.deepEqual(stagingSeed(), seed, "the same bytes every run");
});

test("given the seed's config, it is synthetic, holds no private term, and production refuses it", () => {
  const text = readFileSync(join(SEED_DIR, "config.json"), "utf8");
  const c = JSON.parse(text);
  assert.equal(c.synthetic, true);
  assert.deepEqual(c.private_terms, []);
  assert.ok(checkConfig(text, "staging").ok);
  assert.ok(!checkConfig(text, "production").ok);
});

test("given staging, the seed is one request a Lesson holding the Worker's own statement list, and a second run changes nothing", async () => {
  const { write, all } = sqlite();
  const sent = [];
  const ids = await seedStaging({ env: "staging", write: async (s) => (sent.push(s), write(s)) });
  assert.deepEqual(sent, stagingSeed().map((l) => recordSql(l.record, l.indexed)));
  assert.deepEqual(ids, stagingSeed().map((l) => l.id));
  const once = all();
  assert.deepEqual(once.lessons.map((r) => r.id), ids);
  assert.equal(once.lesson_search_public.length, 2);
  assert.deepEqual(once.curation_log, [], "a seed is not the Owner's curation");
  assert.deepEqual(once.proposals, []);
  await seedStaging({ env: "staging", write });
  assert.deepEqual(all(), once);
});

test("given a seed that failed halfway, it stops there, and the next run ends with the same rows as a clean one", async () => {
  const clean = sqlite();
  await seedStaging({ env: "staging", write: clean.write });
  const { write, all } = sqlite();
  let n = 0;
  await assert.rejects(seedStaging({ env: "staging", write: async (s) => { if (++n === 2) throw new Error("D1 answered 500"); await write(s); } }), /D1 answered 500/);
  assert.equal(n, 2);
  assert.equal(all().lessons.length, 1);
  await seedStaging({ env: "staging", write });
  assert.deepEqual(all(), clean.all());
});

test("security: given any environment but staging, the seed refuses before writing", async () => {
  for (const env of ["production", "local", "", undefined, "Staging"]) {
    let wrote = 0;
    await assert.rejects(seedStaging({ env, write: async () => { wrote++; } }), /staging seed: refused/);
    assert.equal(wrote, 0);
  }
});

const configs = (env) => ({
  cadence: { env: { [env]: {} } },
  [REPERTOIRE]: { env: { [env]: { d1_databases: [{ binding: "DB", database_name: `polyphony-repertoire-${env}`, migrations_dir: "migrations" }] } } },
});
function fakes() {
  const calls = [];
  return {
    calls,
    guard: (c, args) => (calls.push(`${c} ${args.join(" ")}`), { status: 0, stdout: "[]" }),
    api: { liveTag: async () => null },
    checkNames: async (c) => (calls.push(`${c} names`), []),
    checkLosses: async () => (calls.push("losses"), { lines: [], problems: [] }),
    checkStorage: async (c) => (calls.push(`${c} storage`), []),
    seedStorage: async (c) => (calls.push(`${c} seed`), 3),
  };
}
const base = (env) => ({ env, sha: SHA, manifest: { workers: {} }, configs: configs(env), storageChecked: [REPERTOIRE], seeded: [REPERTOIRE] });

test("given a staging run, prepared or deployed, Repertoire is seeded after its name check, the check for lost data, its migrations and storage check and before any Worker deploys", async () => {
  for (const lists of [{ components: ["cadence"], prepare: [REPERTOIRE], held: [REPERTOIRE] }, { components: [REPERTOIRE, "cadence"] }]) {
    const f = fakes();
    const r = await deployWorkers({ ...base("staging"), ...lists, ...f });
    const at = (re) => f.calls.findIndex((c) => re.test(c));
    const order = [at(/repertoire names/), at(/^losses$/), at(/repertoire d1 migrations apply DB --remote --env staging/), at(/repertoire storage/), at(/repertoire seed/), at(/^\S+ deploy /)];
    assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), f.calls.join("\n"));
    assert.equal(f.calls.filter((c) => c.endsWith(" seed")).length, 1);
    assert.match(r.lines.join("\n"), /motif-repertoire: staging seed written \(3 sample Lessons\)/);
  }
});

test("security: given a failed storage check or a failed seed, no Worker deploys; given a run without Repertoire, nothing is seeded", async () => {
  const f = fakes();
  await assert.rejects(deployWorkers({ ...base("staging"), components: ["cadence"], prepare: [REPERTOIRE], ...f, checkStorage: async () => ["table links is missing"] }), /table links is missing/);
  assert.ok(!f.calls.some((c) => / (seed|deploy)\b/.test(c)), f.calls.join("\n"));
  const g = fakes();
  await assert.rejects(deployWorkers({ ...base("staging"), components: ["cadence"], prepare: [REPERTOIRE], ...g, seedStorage: async () => { throw new Error("D1 answered 500"); } }), /D1 answered 500/);
  assert.ok(!g.calls.some((c) => / deploy /.test(c)), g.calls.join("\n"));
  const h = fakes();
  await assert.rejects(deployWorkers({ ...base("staging"), components: ["cadence"], prepare: [REPERTOIRE], ...h, seedStorage: undefined }), /no seed is wired/);
  const i = fakes();
  await deployWorkers({ ...base("staging"), components: ["cadence"], ...i });
  assert.ok(!i.calls.some((c) => c.endsWith(" seed")));
});

test("security: given production, a run told to seed is refused before anything runs", async () => {
  const f = fakes();
  await assert.rejects(deployWorkers({ ...base("production"), components: [REPERTOIRE, "cadence"], ...f }), /staging seed: refused for production/);
  assert.deepEqual(f.calls, []);
});

const TOKEN = "sentinel-token-value";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test("given statements, d1Batch sends them as one batch of bound statements to the database's query endpoint", async () => {
  const seen = [];
  const api = cfApi({ token: TOKEN, accountId: ACCOUNT, fetchImpl: async (url, init) => (seen.push({ url, init }), answer(200, { success: true, result: [{ success: true }, { success: true }] })) });
  await api.d1Batch("db-1", [["DELETE FROM t WHERE id = ?", ["a"]], ["INSERT INTO t (id) VALUES (?)", ["it's"]]]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/db-1/query`);
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(JSON.parse(seen[0].init.body), { batch: [{ sql: "DELETE FROM t WHERE id = ?", params: ["a"] }, { sql: "INSERT INTO t (id) VALUES (?)", params: ["it's"] }] });
});

test("security: given a refused or half-run batch, d1Batch throws without the token, the account, the SQL or a value", async () => {
  const good = { success: true };
  for (const [status, body, want] of [
    [403, {}, /answered 403$/],
    [400, { errors: [{ code: 7500, message: "sentinel-value" }, { code: "sentinel-value" }] }, /answered 400 \(Cloudflare error 7500\)$/],
    [200, { success: false, errors: [{ code: 7400, message: "SELECT" }], result: [] }, /did not run every statement \(Cloudflare error 7400\)$/],
    [200, { success: false, result: [good, good] }, /did not run every statement/],
    [200, { success: true, result: [good, { success: false, error: "sentinel-value" }] }, /statement 2 of 2/],
    [200, { success: true, result: [good] }, /did not run every statement/],
    [200, {}, /did not run every statement/],
  ]) {
    const api = cfApi({ token: TOKEN, accountId: ACCOUNT, fetchImpl: async () => answer(status, body) });
    await assert.rejects(api.d1Batch("db-1", [["SELECT ?", ["sentinel-value"]], ["SELECT 2", []]]), (e) => {
      assert.match(e.message, want);
      for (const s of [TOKEN, ACCOUNT, "sentinel-value", "SELECT"]) assert.ok(!e.message.includes(s), s);
      return true;
    });
  }
});
