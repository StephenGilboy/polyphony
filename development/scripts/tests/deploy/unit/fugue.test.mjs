// FUG-0011 PR 3: the deploy can provision and configure Fugue. Fugue's
// secrets come from the manifest (the claims verifier, the duplicate-key
// secret, the Feed cursor keys in the new fugue-cursor-keys kind, and the
// fugue-index pair), each in the shape Fugue's own loaders accept; the
// storage check reads every table and index Fugue's migrations make; and
// POLYPHONY_FUGUE_CONFIG reaches the jobs that need it. PR 4 releases
// Fugue: both environments deploy it, before Cadence binds it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { KINDS, planGenerated, readManifest, sourceFingerprint } from "../../../deploy/lib/generated.mjs";
import { componentsFor, deployOrder, placeholdersInRun } from "../../../deploy/lib/workers.mjs";
import { FUGUE_D1_CHECK, runFugueD1Check } from "../../../deploy/checks/fugue-d1.mjs";
import { FUGUE_CURSOR_KID } from "../../../deploy/lib/generated.mjs";
import { createIndexVerifyingKeys, createKeys } from "../../../../../edge/packages/fugue/src/node.ts";

// The backup signing root (OPS-0005), well-formed, made here so no file holds one.
const SIGNING_ROOT = Buffer.alloc(32, 0x22).toString("base64url");

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const COMMITTED = readManifest(JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/secrets.json"), "utf8")));
const PASS = "staging-passphrase-for-tests-only";
const SEED = Buffer.alloc(32, 9).toString("base64url");
let n = 0;
const gen = { random: (len) => Buffer.alloc(len, ++n) };
const FUGUE = "motif-fugue";
const FUGUE_NAMES = ["BACKUP_SIGNING_KEY", "CADENCE_VERIFYING_KEYS", "FUGUE_DUPLICATE_KEY_SECRET", "FUGUE_CURSOR_KEYS", "FUGUE_INDEX_SIGNING_KEY", "FUGUE_INDEX_VERIFYING_KEYS"];

const b64 = (s) => Uint8Array.from(Buffer.from(s, "base64url"));

test("given the committed manifest, Fugue's secrets are the claims verifier, the duplicate-key secret, the Feed cursor keys and the fugue-index pair", () => {
  assert.deepEqual(COMMITTED.workers[FUGUE], [
    { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
    { name: "FUGUE_DUPLICATE_KEY_SECRET", kind: "random32" },
    { name: "FUGUE_CURSOR_KEYS", kind: "fugue-cursor-keys" },
    { name: "FUGUE_INDEX_SIGNING_KEY", kind: "ed25519-private", pair: "fugue-index" },
    { name: "FUGUE_INDEX_VERIFYING_KEYS", kind: "ed25519-public", pair: "fugue-index" },
    // OPS-0005 (D-397): what Fugue signs its copies' index with.
    { name: "BACKUP_SIGNING_KEY", kind: "backup-signing-key" },
  ]);
  assert.ok(KINDS.includes("fugue-cursor-keys"));
});

for (const env of ["staging", "production"]) {
  test(`given ${env} deploying Fugue for the first time, every Fugue secret is made once, in the shape Fugue's loaders accept`, async () => {
    const r = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: COMMITTED, env, existing: {}, deployed: [FUGUE, "cadence"], passphrase: env === "staging" ? PASS : undefined, claimsSeed: env === "production" ? SEED : undefined, turnstileSecrets: {}, gen });
    assert.deepEqual(r.problems, []);
    const put = r.put[FUGUE];
    assert.deepEqual(Object.keys(put).sort(), [...FUGUE_NAMES].sort());
    // The claims half is the same public set Cadence's signing key belongs to.
    assert.equal(JSON.parse(put.CADENCE_VERIFYING_KEYS).keys[0].x, JSON.parse(r.put.cadence.CADENCE_SIGNING_KEY).x);
    // Feed cursor keys: the current key with a fixed kid, no earlier ones, 32 random bytes.
    const cursor = JSON.parse(put.FUGUE_CURSOR_KEYS);
    assert.deepEqual(Object.keys(cursor).sort(), ["accepted", "current"]);
    assert.deepEqual(cursor.accepted, []);
    assert.deepEqual(Object.keys(cursor.current).sort(), ["kid", "secret"]);
    assert.equal(cursor.current.kid, FUGUE_CURSOR_KID);
    assert.match(cursor.current.secret, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(cursor.current.secret, put.FUGUE_DUPLICATE_KEY_SECRET, "the two secrets never share bytes (Fugue refuses SameKeyBytes)");
    const keys = createKeys(put.FUGUE_DUPLICATE_KEY_SECRET, cursor);
    assert.ok(keys.ok, JSON.stringify(keys));
    // The index pair: Fugue signs with a JWK carrying its kid and verifies with the same kid.
    const signing = JSON.parse(put.FUGUE_INDEX_SIGNING_KEY);
    const set = JSON.parse(put.FUGUE_INDEX_VERIFYING_KEYS);
    assert.match(signing.kid, /^fugue-index-[0-9a-f]{8}$/);
    assert.equal(set.keys[0].kid, signing.kid);
    assert.equal(set.keys[0].x, signing.x);
    assert.equal(set.keys[0].d, undefined);
    const verifying = await createIndexVerifyingKeys(set.keys.map((k) => ({ kid: k.kid, publicKey: b64(k.x) })));
    assert.ok(verifying.ok, JSON.stringify(verifying));
  });
}

test("given Fugue's secrets already present, a later run makes none of them again (the cursor keys are made once, never sourced)", () => {
  const existing = { [FUGUE]: FUGUE_NAMES, cadence: ["CADENCE_SIGNING_KEY", "CADENCE_VERIFYING_KEYS"] };
  const first = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: COMMITTED, env: "staging", existing: {}, deployed: [FUGUE, "cadence"], passphrase: PASS, gen });
  const again = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: COMMITTED, env: "staging", existing, deployed: [FUGUE, "cadence"], current: [FUGUE, "cadence"], liveSource: first.source, passphrase: PASS, gen });
  assert.deepEqual(again.problems, []);
  assert.deepEqual(again.put, {});
  // The sourced fingerprint covers only the backup signing key and the claims half: a new cursor key would never change it.
  const before = sourceFingerprint([["BACKUP_SIGNING_KEY", first.put[FUGUE].BACKUP_SIGNING_KEY], ["CADENCE_VERIFYING_KEYS", first.put[FUGUE].CADENCE_VERIFYING_KEYS]]);
  assert.equal(first.source[FUGUE], before);
});

test("given Fugue held, nothing is planned for it and its pairs are no problem", () => {
  const r = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: COMMITTED, env: "staging", existing: {}, deployed: ["cadence", "motif-tonic"], passphrase: PASS, gen });
  assert.deepEqual(r.problems, []);
  assert.equal(r.put[FUGUE], undefined);
});

test("given the repo, Fugue deploys in both environments, before Cadence, and nothing is held or merely prepared for it (FUG-0011 PR 4)", () => {
  const held = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/held.json"), "utf8"));
  const all = readdirSync(join(REPO, "edge/workers"));
  const list = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8"));
  for (const env of ["staging", "production"]) {
    const run = componentsFor(env, all, list, held);
    assert.ok(run.components.includes(FUGUE), `${env} deploys Fugue`);
    assert.ok(!run.held.includes(FUGUE), `${env} doesn't hold Fugue`);
    assert.ok(!run.prepare.includes(FUGUE), `${env} doesn't merely prepare Fugue`);
    const order = deployOrder(run.components);
    assert.ok(order.indexOf(FUGUE) < order.indexOf("cadence"), `${env} deploys Fugue before Cadence binds it`);
    // Deploying Fugue fills its config in both environments, so both jobs need POLYPHONY_FUGUE_CONFIG.
    assert.ok(placeholdersInRun(REPO, env).has("{{fugue-config}}"), `${env} needs {{fugue-config}}`);
  }
});

/** Fugue's migrations applied to an in-memory SQLite, and an exec the check calls. */
function sqliteExec() {
  const db = new DatabaseSync(":memory:");
  const dir = join(REPO, "edge/workers/motif-fugue/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  const calls = [];
  const exec = async (statements) => {
    calls.push(statements);
    try {
      let rows = [];
      for (const s of statements) rows = db.prepare(s).all();
      return { ok: true, rows };
    } catch {
      return { ok: false, rows: [] };
    }
  };
  return { db, exec, calls };
}

/** Every table and index Fugue's migrations create, read from the files themselves. */
function migrationNames() {
  const dir = join(REPO, "edge/workers/motif-fugue/migrations");
  const text = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort().map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
  const pick = (re) => [...text.matchAll(re)].map((m) => m[1]).sort();
  return { tables: pick(/CREATE TABLE (?:IF NOT EXISTS )?([a-z_]+)/gi), indexes: pick(/CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?([a-z_]+)/gi) };
}

test("given Fugue's migrations, the storage check passes, reads the schema in one SELECT and writes nothing, in full or schema only", async () => {
  for (const schemaOnly of [false, true]) {
    const { exec, calls } = sqliteExec();
    assert.deepEqual(await runFugueD1Check(exec, { schemaOnly }), []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].length, 1);
    assert.match(calls[0][0], /^SELECT /);
  }
});

test("given the check's lists, they are exactly the tables and indexes Fugue's migrations make, so a new migration can't slip past it", () => {
  const names = migrationNames();
  assert.deepEqual([...FUGUE_D1_CHECK.tables].sort(), names.tables);
  assert.deepEqual([...FUGUE_D1_CHECK.indexes].sort(), names.indexes);
});

test("security: given a dropped table or index, the storage check fails naming it", async () => {
  for (const drop of ["DROP INDEX feed_log_post", "DROP INDEX sends_sender_post", "DROP TABLE duplicate_keys", "DROP TABLE post_history"]) {
    const { db, exec } = sqliteExec();
    db.exec(drop);
    const problems = await runFugueD1Check(exec);
    assert.match(problems.join("\n"), new RegExp(`${drop.split(" ").pop()} is missing`), drop);
  }
});

test("given the schema can't be read, the check fails saying so", async () => {
  assert.match((await runFugueD1Check(async () => ({ ok: false, rows: [] }))).join("\n"), /reading the schema failed/);
});

test("given the workflow and repo settings, POLYPHONY_FUGUE_CONFIG reaches the staging, production-plan and production jobs only, and self-hosting documents it", () => {
  const wf = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const jobs = wf.split(/\n  (?=[a-z-]+:\n)/).map((block) => [block.match(/^([a-z-]+):/)?.[1], block]);
  const passing = jobs.filter(([, b]) => /POLYPHONY_FUGUE_CONFIG: \$\{\{ secrets\.POLYPHONY_FUGUE_CONFIG \}\}/.test(b)).map(([name]) => name).sort();
  assert.deepEqual(passing, ["production", "production-plan", "staging"]);
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const env of ["staging", "production", "production-plan"]) assert.ok(settings.environments[env].secrets.includes("POLYPHONY_FUGUE_CONFIG") && !settings.environments[env].variables.includes("POLYPHONY_FUGUE_CONFIG"), env);
  for (const env of ["staging-live", "drift"]) for (const k of ["variables", "secrets"]) assert.ok(!(settings.environments[env]?.[k] ?? []).includes("POLYPHONY_FUGUE_CONFIG"), env);
  assert.match(readFileSync(join(REPO, "development/self-hosting.md"), "utf8"), /^\| `POLYPHONY_FUGUE_CONFIG` \|.*\| secret in `staging`, `production-plan`, `production` \|$/m);
});
