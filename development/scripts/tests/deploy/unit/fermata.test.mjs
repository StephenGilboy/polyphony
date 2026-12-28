// FER-0004 (D-256, FU-440, FU-450, drift 15): the deploy's handover for
// Fermata. Migrations for every deployed or prepared Worker before any
// deploy; held Workers whose storage is prepared on staging only; a bound
// id that names another component refused; Fermata's secrets generated;
// POLYPHONY_FERMATA_LIFETIMES required exactly when a Worker in the run
// uses it; and FU-440's real-D1 check, run here against SQLite, now for a
// deployed Fermata too: in full on staging, schema only on production (D-356).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { boundNameProblems, componentsFor, deployWorkers, migrationTargets, placeholdersInRun } from "../../../deploy/lib/workers.mjs";
import { planGenerated, readManifest } from "../../../deploy/lib/generated.mjs";
import { CONDITIONAL_VARS, checkJob, requiredNames } from "../../../deploy/lib/config.mjs";
import { FERMATA_D1_CHECK, runFermataD1Check, syntheticGrantId } from "../../../deploy/checks/fermata-d1.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";

// The backup signing root (OPS-0005), well-formed, made here so no file holds one.
const SIGNING_ROOT = Buffer.alloc(32, 0x22).toString("base64url");

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const SHA = "a".repeat(40);
const empty = readManifest({ workers: {} });
const LIFETIMES = JSON.stringify({ sign_in_link: 420, access_token: 1800, grant_visitor: 864000, grant_owner: 432000 });

const d1Config = (c, env) => ({ env: { [env]: { d1_databases: [{ binding: "DB", database_name: `polyphony-${c}-${env}`, database_id: `{{${c}-d1-id-${env}}}`, migrations_dir: "migrations" }] } } });
const plainConfig = (env) => ({ env: { [env]: {} } });

function fakes({ fail = {} } = {}) {
  const calls = [];
  const guard = (component, args) => {
    calls.push([component, ...args].join(" "));
    if (args[0] === "secret" && args[1] === "list") return { status: 0, stdout: "[]" };
    const key = `${component} ${args.slice(0, 3).join(" ")}`;
    return { status: fail[key] ? 1 : 0, stdout: "" };
  };
  return { calls, guard, api: { liveTag: async () => null }, checkNames: async () => [], checkLosses: async () => ({ lines: [], problems: [] }) };
}

test("given the held list's prepare_storage, staging prepares those held Workers and production prepares none; a name not held is refused", () => {
  const all = ["cadence", "fermata", "motif-echo", "motif-fugue"];
  const list = { workers: ["cadence", "motif-echo"] };
  const held = { workers: ["fermata", "motif-fugue"], prepare_storage: ["fermata"] };
  assert.deepEqual(componentsFor("staging", all, list, held).prepare, ["fermata"]);
  assert.deepEqual(componentsFor("production", all, list, held).prepare, []);
  assert.deepEqual(componentsFor("staging", all, list, held).components, ["motif-echo", "cadence"]);
  assert.throws(() => componentsFor("staging", all, list, { workers: ["motif-fugue"], prepare_storage: ["fermata"] }), /prepare_storage.*fermata/);
  assert.throws(() => componentsFor("staging", all, list, { workers: ["fermata"], prepare_storage: "fermata" }), /prepare_storage/);
});

test("given the repo, Fermata is released to staging (FU-470, D-318) and production (CAD-0005): deployed in both, so its migrations run as a deployed Worker's, and it is never prepared", () => {
  const held = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/held.json"), "utf8"));
  const all = readdirSync(join(REPO, "edge/workers"));
  const list = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8"));
  // FUG-0011 PR 3: staging prepares held Fugue's storage; Fermata isn't held, so never prepared.
  assert.ok(!componentsFor("staging", all, list, held).prepare.includes("fermata"));
  assert.ok(componentsFor("staging", all, list, held).components.includes("fermata"));
  assert.ok(componentsFor("production", all, list, held).components.includes("fermata"));
  assert.deepEqual(componentsFor("production", all, list, held).prepare, []);
});

test("given deployed and prepared Workers, migrations run for each one binding D1 with migrations, and for no held Worker that isn't prepared", () => {
  const configs = { cadence: plainConfig("staging"), fermata: d1Config("fermata", "staging"), "motif-fugue": d1Config("motif-fugue", "staging"), "motif-echo": plainConfig("staging") };
  assert.deepEqual(migrationTargets("staging", ["motif-echo", "cadence"], ["fermata"], configs), ["fermata"]);
  assert.deepEqual(migrationTargets("staging", ["motif-echo", "cadence", "motif-fugue"], [], configs), ["motif-fugue"]);
  assert.deepEqual(migrationTargets("production", ["cadence"], [], { cadence: plainConfig("production") }), []);
});

test("given a staging run, migrations are applied before any wrangler deploy, the storage check runs for prepared Workers, and they are not deployed", async () => {
  const f = fakes();
  const checked = [];
  const configs = { cadence: plainConfig("staging"), fermata: d1Config("fermata", "staging") };
  const r = await deployWorkers({ components: ["cadence"], prepare: ["fermata"], configs, env: "staging", sha: SHA, ...f, manifest: empty, checkStorage: async (c) => (checked.push(c), []) });
  const firstDeploy = f.calls.findIndex((c) => / deploy /.test(` ${c} `) && !c.includes("migrations"));
  const migrate = f.calls.findIndex((c) => c.startsWith("fermata d1 migrations apply DB --remote --env staging"));
  assert.ok(migrate >= 0, f.calls.join("\n"));
  assert.ok(migrate < firstDeploy, f.calls.join("\n"));
  assert.deepEqual(checked, ["fermata"]);
  assert.ok(!f.calls.some((c) => c.startsWith("fermata deploy")));
  assert.deepEqual(r.deployed, ["cadence"]);
  assert.match(r.lines.join("\n"), /fermata: held; storage prepared/);
});

test("security: given a failed migration or a failed storage check, the job stops before any deploy", async () => {
  const configs = { cadence: plainConfig("staging"), fermata: d1Config("fermata", "staging") };
  const f = fakes({ fail: { "fermata d1 migrations apply": true } });
  await assert.rejects(deployWorkers({ components: ["cadence"], prepare: ["fermata"], configs, env: "staging", sha: SHA, ...f, manifest: empty, checkStorage: async () => [] }), /migrations/);
  assert.ok(!f.calls.some((c) => c.startsWith("cadence deploy")));
  const g = fakes();
  await assert.rejects(deployWorkers({ components: ["cadence"], prepare: ["fermata"], configs, env: "staging", sha: SHA, ...g, manifest: empty, checkStorage: async () => ["a trigger is missing"] }), /storage check.*a trigger is missing/);
  assert.ok(!g.calls.some((c) => c.startsWith("cadence deploy")));
});

// D-356 (FU-498): a deployed Worker with a storage check runs it after its
// migrations and before any deploy: in full on staging, schema only on production.
test("given Fermata deployed to staging, its storage check runs in full after its migrations and before any Worker deploys (D-356)", async () => {
  const f = fakes();
  const checked = [];
  const configs = { cadence: plainConfig("staging"), fermata: d1Config("fermata", "staging") };
  const checkStorage = async (c, mode) => (checked.push([c, mode, f.calls.length]), []);
  const r = await deployWorkers({ components: ["fermata", "cadence"], configs, env: "staging", sha: SHA, ...f, manifest: empty, checkStorage, storageChecked: ["fermata"] });
  assert.deepEqual(checked.map(([c, m]) => [c, m]), [["fermata", "full"]]);
  const migrate = f.calls.findIndex((c) => c.startsWith("fermata d1 migrations apply DB --remote --env staging"));
  const firstDeploy = f.calls.findIndex((c) => / deploy /.test(` ${c} `) && !c.includes("migrations"));
  assert.ok(migrate >= 0 && migrate < checked[0][2], f.calls.join("\n"));
  assert.ok(firstDeploy >= checked[0][2], f.calls.join("\n"));
  assert.deepEqual(r.deployed.sort(), ["cadence", "fermata"]);
});

test("given Fermata deployed to production, its storage check runs schema only (D-356): production never gets the synthetic rows", async () => {
  const f = fakes();
  const checked = [];
  const configs = { cadence: plainConfig("production"), fermata: d1Config("fermata", "production") };
  await deployWorkers({ components: ["fermata", "cadence"], configs, env: "production", sha: SHA, ...f, manifest: empty, checkStorage: async (c, mode) => (checked.push([c, mode]), []), storageChecked: ["fermata"] });
  assert.deepEqual(checked, [["fermata", "schema"]]);
});

test("security (D-356): given a deployed Fermata whose storage check fails, or no check wired, the job stops before any deploy", async () => {
  for (const env of ["staging", "production"]) {
    const configs = { cadence: plainConfig(env), fermata: d1Config("fermata", env) };
    const f = fakes();
    await assert.rejects(deployWorkers({ components: ["fermata", "cadence"], configs, env, sha: SHA, ...f, manifest: empty, checkStorage: async () => ["trigger audit_log_no_update is missing"], storageChecked: ["fermata"] }), /storage check \(D-356\): fermata: trigger audit_log_no_update is missing/);
    assert.ok(!f.calls.some((c) => / deploy /.test(` ${c} `) && !c.includes("migrations")), f.calls.join("\n"));
    const g = fakes();
    await assert.rejects(deployWorkers({ components: ["fermata", "cadence"], configs, env, sha: SHA, ...g, manifest: empty, storageChecked: ["fermata"] }), /storage check \(D-356\).*no storage check is wired/);
    assert.ok(!g.calls.some((c) => / deploy /.test(` ${c} `) && !c.includes("migrations")), g.calls.join("\n"));
  }
});

test("given a deployed Worker with migrations but no storage check, none runs for it (D-356 covers the Workers that have one)", async () => {
  const f = fakes();
  const checked = [];
  const configs = { cadence: plainConfig("staging"), "motif-fugue": d1Config("motif-fugue", "staging") };
  await deployWorkers({ components: ["motif-fugue", "cadence"], configs, env: "staging", sha: SHA, ...f, manifest: empty, checkStorage: async (c) => (checked.push(c), []), storageChecked: ["fermata"] });
  assert.deepEqual(checked, []);
});

test("security (FU-450): given a migration target or a prepared Worker whose bound id is wrongly named, the run stops before any d1 migrations apply", async () => {
  const configs = { cadence: plainConfig("staging"), fermata: d1Config("fermata", "staging"), "motif-fugue": d1Config("motif-fugue", "staging") };
  for (const [components, prepare, wrong] of [
    [["cadence"], ["fermata"], "fermata"],
    [["cadence", "motif-fugue"], [], "motif-fugue"],
    [["cadence", "motif-fugue"], ["fermata"], "fermata"],
  ]) {
    const f = fakes();
    const named = [];
    const checked = [];
    const checkNames = async (c) => (named.push(c), c === wrong ? ["D1 binding DB: database d1 is named \"polyphony-tonic-staging\", not polyphony-" + c.replace(/^motif-/, "") + "-staging"] : []);
    await assert.rejects(deployWorkers({ components, prepare, configs, env: "staging", sha: SHA, ...f, checkNames, manifest: empty, checkStorage: async (c) => (checked.push(c), []) }), new RegExp(`bound resources.*${wrong}`));
    assert.ok(!f.calls.some((c) => c.includes("d1 migrations")), f.calls.join("\n"));
    assert.deepEqual(f.calls, [], "nothing at all reaches wrangler");
    assert.deepEqual(checked, [], "no storage check runs on a wrongly named database");
    for (const c of [...components, ...prepare]) assert.ok(named.includes(c), `${c}'s names are checked`);
  }
});

test("security (FU-450): given migrations to run and no name check wired, the run stops before any d1 migrations apply", async () => {
  const configs = { cadence: plainConfig("staging"), fermata: d1Config("fermata", "staging") };
  const f = fakes();
  await assert.rejects(deployWorkers({ components: ["cadence"], prepare: ["fermata"], configs, env: "staging", sha: SHA, ...f, checkNames: undefined, manifest: empty, checkStorage: async () => [] }), /bound resources.*no name check/);
  assert.deepEqual(f.calls, []);
});

test("security (FU-450): given a bound D1 or KV id whose real name is another component's, it is a problem", async () => {
  const config = { kv_namespaces: [{ binding: "OAUTH_KV", id: "kv1" }], d1_databases: [{ binding: "DB", database_name: "polyphony-fermata-staging", database_id: "d1" }] };
  const api = { kvTitle: async () => "polyphony-tonic-staging", d1Name: async () => "polyphony-fugue-staging" };
  const p = await boundNameProblems({ config, env: "staging", api, component: "fermata" });
  assert.equal(p.length, 2, p.join("\n"));
  for (const x of p) assert.match(x, /polyphony-fermata-staging/);
  const ok = await boundNameProblems({ config, env: "staging", api: { kvTitle: async () => "polyphony-fermata-staging", d1Name: async () => "polyphony-fermata-staging" }, component: "fermata" });
  assert.deepEqual(ok, []);
});

test("given Fermata's manifest rows, the deploy puts the environment's Subject pepper, the Owner's email, a random Sign-in link key, the Owner's TOTP secret, a random backup code pepper (FER-0008), a random seal key for the Owner's stored TOTP secret (FER-0012) and, in production only, the widget's Turnstile secret (CAD-0005), and refuses without the email", () => {
  const manifest = readManifest(JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/secrets.json"), "utf8")));
  assert.deepEqual(manifest.workers.fermata, [
    { name: "SUBJECT_PEPPER", kind: "subject-pepper" },
    { name: "OWNER_EMAIL", kind: "owner-email" },
    { name: "SIGN_IN_LINK_KEY", kind: "random32" },
    { name: "OWNER_TOTP_SECRET", kind: "owner-totp" },
    { name: "OWNER_BACKUP_PEPPER", kind: "random32" },
    // FER-0012 (D-374): the key Fermata seals the Owner's re-enrolled TOTP secret under.
    { name: "OWNER_TOTP_KEY", kind: "random32" },
    // CAD-0005 (FU-497): production's widget secret; staging puts nothing for it (D-267).
    { name: "TURNSTILE_SECRET", kind: "turnstile-secret" },
    // OPS-0005 (D-397): what Fermata signs its copies' index with.
    { name: "BACKUP_SIGNING_KEY", kind: "backup-signing-key" },
  ]);
  const pepper = Buffer.alloc(32, 7).toString("base64url");
  const only = readManifest({ workers: { fermata: manifest.workers.fermata } });
  // A synthetic 160-bit base32 secret, built in parts so the secrets scan never takes it for a key.
  const ownerTotpSecret = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
  const r = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: only, env: "staging", deployed: ["fermata"], subjectPepper: pepper, ownerEmail: "owner@example.test", ownerTotpSecret, passphrase: "staging-passphrase-for-tests-only" });
  assert.deepEqual(r.problems, []);
  const { SIGN_IN_LINK_KEY: linkKey, OWNER_BACKUP_PEPPER: backupPepper, OWNER_TOTP_KEY: sealKey, BACKUP_SIGNING_KEY: signingKey, ...rest } = r.put.fermata;
  // FER-0012 (D-374): staging's is the bootstrap's too, never derived from the passphrase.
  assert.deepEqual(rest, { SUBJECT_PEPPER: pepper, OWNER_EMAIL: "owner@example.test", OWNER_TOTP_SECRET: ownerTotpSecret });
  assert.equal(JSON.parse(signingKey).kid.replace(/-[0-9a-f]{8}$/, ""), "fermata");
  assert.equal(Buffer.from(linkKey, "base64url").length, 32, "the link key is 32 random bytes");
  assert.notEqual(linkKey, pepper);
  assert.equal(Buffer.from(backupPepper, "base64url").length, 32, "the backup code pepper is 32 random bytes");
  assert.equal(Buffer.from(sealKey, "base64url").length, 32, "the TOTP seal key is 32 random bytes");
  assert.equal(new Set([sealKey, backupPepper, linkKey, pepper]).size, 4, "four separate secrets (threat model B9)");
  const missing = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: only, env: "staging", deployed: ["fermata"], subjectPepper: pepper, passphrase: "staging-passphrase-for-tests-only" });
  assert.match(missing.problems.join("\n"), /OWNER_EMAIL.*POLYPHONY_OWNER_EMAIL/);
  assert.doesNotMatch(missing.problems.join("\n"), new RegExp(pepper));
});

test("given the Workers a run deploys or prepares, the lifetimes are required exactly when one of them uses {{fermata-lifetimes}}", () => {
  assert.deepEqual(CONDITIONAL_VARS.POLYPHONY_FERMATA_LIFETIMES, ["{{fermata-lifetimes}}"]);
  assert.ok(placeholdersInRun(REPO, "staging").has("{{fermata-lifetimes}}"), "staging prepares Fermata");
  assert.ok(placeholdersInRun(REPO, "production").has("{{fermata-lifetimes}}"), "production deploys Fermata (CAD-0005)");
});

test("security: given a job whose run uses the lifetimes, it refuses to start without them or with a bad shape, naming the variable only", () => {
  const uses = new Set(["{{fermata-lifetimes}}"]);
  // staging-live: a job whose own names are few, so only the lifetimes rule speaks.
  const base = Object.fromEntries(requiredNames("staging-live").map((n) => [n, "set"]));
  assert.deepEqual(checkJob("staging-live", base, { placeholders: new Set() }), []);
  for (const [value, why] of [[undefined, /POLYPHONY_FERMATA_LIFETIMES not set/], ["{}", /POLYPHONY_FERMATA_LIFETIMES/], ["not json at all", /POLYPHONY_FERMATA_LIFETIMES/]]) {
    const env = value === undefined ? base : { ...base, POLYPHONY_FERMATA_LIFETIMES: value };
    const p = checkJob("staging-live", env, { placeholders: uses });
    assert.ok(p.some((x) => why.test(x)), `${value}: ${p.join("; ")}`);
    if (value !== undefined) assert.ok(!p.join(" ").includes(value), "never echoes the value");
  }
  assert.deepEqual(checkJob("staging-live", { ...base, POLYPHONY_FERMATA_LIFETIMES: LIFETIMES }, { placeholders: uses }), []);
});

// FU-440's check, against SQLite with Fermata's migrations: D1 runs SQLite,
// and real D1 runs the same check in the staging deploy.
function sqliteExec() {
  const db = new DatabaseSync(":memory:");
  const dir = join(REPO, "edge/workers/fermata/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  const exec = async (statements) => {
    db.exec("BEGIN");
    try {
      let rows = [];
      for (const s of statements) rows = db.prepare(s).all();
      db.exec("COMMIT");
      return { ok: true, rows };
    } catch {
      db.exec("ROLLBACK");
      return { ok: false, rows: [] };
    }
  };
  return { db, exec };
}

test("given Fermata's migrations on SQLite, FU-440's storage check passes, and passes again adding nothing", async () => {
  const { db, exec } = sqliteExec();
  assert.deepEqual(await runFermataD1Check(exec), []);
  const count = (t) => db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;
  const before = { audit: count("audit_log"), links: count("sign_in_links"), lastUsed: count("last_used") };
  assert.deepEqual(await runFermataD1Check(exec), []);
  assert.deepEqual({ audit: count("audit_log"), links: count("sign_in_links"), lastUsed: count("last_used") }, before);
  assert.equal(FERMATA_D1_CHECK.triggers.length, 50);
  assert.equal(db.prepare("SELECT count(*) AS n FROM lockdown_events").get().n, 0, "the check never writes a Lockdown row: one would turn staging's Lockdown on");
  assert.equal(FERMATA_D1_CHECK.indexes.length, 20);
});

test("security: given a dropped trigger or index, FU-440's storage check fails naming it", async () => {
  for (const drop of ["DROP TRIGGER owner_held_requests_begin", "DROP TRIGGER owner_held_requests_not_ahead", "DROP TRIGGER owner_held_requests_fixed", "DROP INDEX owner_held_requests_one_open", "DROP INDEX owner_held_requests_enrolment", "DROP INDEX owner_held_requests_created", "DROP TRIGGER owner_totp_enrolments_born_pending", "DROP TRIGGER owner_totp_enrolments_fixed", "DROP TRIGGER owner_totp_enrolments_no_delete", "DROP INDEX owner_totp_enrolments_one_live", "DROP INDEX owner_totp_enrolments_by_owner", "DROP TRIGGER owner_confirmations_begin", "DROP TRIGGER owner_confirmations_not_ahead", "DROP TRIGGER owner_confirmations_steps", "DROP TRIGGER owner_confirmations_follow_session", "DROP INDEX owner_confirmations_one", "DROP INDEX owner_confirmations_opened", "DROP TRIGGER audit_log_no_update", "DROP TRIGGER sign_in_links_issued_once", "DROP INDEX audit_log_one_end", "DROP TRIGGER last_used_from_granted", "DROP INDEX audit_log_one_end_v2", "DROP TRIGGER grants_link_requests_one_purpose", "DROP TRIGGER grants_link_requests_follow_link", "DROP TRIGGER sign_in_link_requests_follow_link", "DROP TRIGGER pending_owner_grants_fixed", "DROP TRIGGER owner_totp_state_forward", "DROP TRIGGER owner_code_failures_fixed", "DROP INDEX pending_owner_grants_one_live", "DROP TRIGGER owner_totp_state_no_delete", "DROP TRIGGER owner_totp_state_no_reset", "DROP TRIGGER owner_backup_sets_fixed", "DROP TRIGGER owner_backup_codes_spend_live", "DROP INDEX owner_backup_codes_spent_by", "DROP TRIGGER lockdown_events_alternate", "DROP TRIGGER lockdown_events_time_is_now", "DROP TRIGGER pending_owner_grant_marks_fixed", "DROP INDEX lockdown_events_on", "DROP INDEX subjects_created", "DROP INDEX audit_log_at", "DROP TRIGGER owner_sessions_begin", "DROP TRIGGER owner_sessions_not_ahead", "DROP TRIGGER owner_sessions_seen_not_ahead", "DROP TRIGGER owner_sessions_fixed", "DROP INDEX owner_sessions_created", "DROP INDEX owner_sessions_subject"]) {
    const { db, exec } = sqliteExec();
    db.exec(drop);
    const problems = await runFermataD1Check(exec);
    assert.ok(problems.length > 0, drop);
    assert.match(problems.join("\n"), new RegExp(drop.split(" ").pop()));
  }
});

test("given schemaOnly (production, D-356), the storage check reads the schema in one SELECT, writes nothing, and still names a dropped trigger", async () => {
  const { db, exec } = sqliteExec();
  const seen = [];
  const spy = async (statements) => (seen.push(...statements), exec(statements));
  assert.deepEqual(await runFermataD1Check(spy, { schemaOnly: true }), []);
  assert.equal(seen.length, 1, seen.join("\n"));
  assert.match(seen[0], /^SELECT /);
  for (const t of ["audit_log", "sign_in_links", "last_used"]) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n, 0, t);
  db.exec("DROP TRIGGER audit_log_no_update");
  assert.match((await runFermataD1Check(exec, { schemaOnly: true })).join("\n"), /audit_log_no_update is missing/);
});

test("security: given D1 refusing PRAGMA recursive_triggers, FU-440's storage check fails naming the PRAGMA (a refused PRAGMA never passes for a trigger refusal)", async () => {
  const { exec } = sqliteExec();
  const noPragma = async (statements) => (statements.some((x) => /^PRAGMA /i.test(x)) ? { ok: false, rows: [] } : exec(statements));
  const problems = await runFermataD1Check(noPragma);
  for (const mode of ["ON", "OFF"]) assert.ok(problems.includes(`PRAGMA recursive_triggers = ${mode} on its own failed`), problems.join("\n"));
});

test("given the synthetic Grant's id, it changes each half-year, so the DELETE check's entry is always younger than D-39's year", () => {
  const id = (iso) => syntheticGrantId(new Date(iso));
  assert.equal(id("2026-01-01T00:00:00Z"), id("2026-06-30T23:59:59Z"));
  assert.notEqual(id("2026-06-30T23:59:59Z"), id("2026-07-01T00:00:00Z"));
  assert.notEqual(id("2026-12-31T23:59:59Z"), id("2027-01-01T00:00:00Z"));
  assert.match(id("2026-12-09T00:00:00Z"), /^fermata-d1-check-grant-2026h2$/);
});

test("given last half-year's synthetic entry is past D-39's year, FU-440's storage check still passes with this half-year's entry (it would fail on the old one)", async () => {
  const { db, exec } = sqliteExec();
  const now = new Date();
  const old = new Date(now.getTime() - 400 * 86400 * 1000);
  db.exec("DROP TRIGGER audit_log_time_is_now");
  db.prepare("INSERT INTO audit_log (at, event, subject_id, grant_id, client_id, client_name, scopes) VALUES (unixepoch() - 400 * 86400, 'granted', ?, ?, 'fermata-d1-check', 'Fermata D1 check', 'echo:read')").run(FERMATA_D1_CHECK.subjectId, syntheticGrantId(old));
  db.exec(readFileSync(join(REPO, "edge/workers/fermata/migrations/0001_fermata_storage.sql"), "utf8"));
  assert.deepEqual(await runFermataD1Check(exec, { now }), []);
  assert.match((await runFermataD1Check(exec, { now: old })).join("\n"), /DELETE of a young Audit entry/);
});

test("given deploy.yml, the staging job passes POLYPHONY_FERMATA_LIFETIMES from the environment's secrets (D-428), production's too, production-plan's for its dry run (D-373), and no other job (CAD-0005)", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const job = (name, next) => yml.slice(yml.indexOf(`\n  ${name}:\n`), next ? yml.indexOf(`\n  ${next}:\n`) : undefined);
  assert.match(job("staging", "staging-live"), /\n {10}POLYPHONY_FERMATA_LIFETIMES: \$\{\{ secrets\.POLYPHONY_FERMATA_LIFETIMES \}\}\n/);
  // CAD-0005: production's job passes it too; the jobs that deploy no Worker don't.
  assert.match(job("production", null), /\n {10}POLYPHONY_FERMATA_LIFETIMES: \$\{\{ secrets\.POLYPHONY_FERMATA_LIFETIMES \}\}\n/);
  // D-373, D-428: production-plan holds production's private settings for its dry run before the approval.
  assert.match(job("production-plan", "full-check"), /\n {10}POLYPHONY_FERMATA_LIFETIMES: \$\{\{ secrets\.POLYPHONY_FERMATA_LIFETIMES \}\}\n/);
  for (const [name, next] of [["staging-live", "production-plan"], ["full-check", "production"]]) assert.doesNotMatch(job(name, next), /FERMATA_LIFETIMES/, name);
});

// FER-0003 PR 3b (D-268): the sign-in limits are deploy config, needed when
// a Worker in the run holds FERMATA_SIGN_IN_LIMITS's placeholder or a Rate
// Limiting binding the deploy fills from them.
test("given the Workers a run deploys or prepares, the sign-in limits are required when Fermata's limits var or its Rate Limiting binding is among them", () => {
  assert.deepEqual(CONDITIONAL_VARS.POLYPHONY_FERMATA_SIGN_IN_LIMITS, ["{{fermata-sign-in-limits}}", "{{fermata-sign-in-network-limit}}"]);
  const staging = placeholdersInRun(REPO, "staging");
  assert.ok(staging.has("{{fermata-sign-in-limits}}") && staging.has("{{fermata-sign-in-network-limit}}"), "staging prepares Fermata");
  assert.ok(placeholdersInRun(REPO, "production").has("{{fermata-sign-in-network-limit}}"), "production deploys Fermata (CAD-0005)");
  const base = Object.fromEntries(requiredNames("staging-live").map((n) => [n, "set"]));
  // Either placeholder alone asks for the variable.
  for (const p of ["{{fermata-sign-in-limits}}", "{{fermata-sign-in-network-limit}}"]) {
    assert.ok(checkJob("staging-live", base, { placeholders: new Set([p]) }).some((x) => /POLYPHONY_FERMATA_SIGN_IN_LIMITS not set/.test(x)), p);
  }
});

test("security: given a job whose run uses the sign-in limits, a bad shape refuses naming the variable only", () => {
  const uses = new Set(["{{fermata-sign-in-network-limit}}"]);
  const base = Object.fromEntries(requiredNames("staging-live").map((n) => [n, "set"]));
  const bad = JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 30 } });
  const p = checkJob("staging-live", { ...base, POLYPHONY_FERMATA_SIGN_IN_LIMITS: bad }, { placeholders: uses });
  assert.ok(p.some((x) => /POLYPHONY_FERMATA_SIGN_IN_LIMITS/.test(x)), p.join("; "));
  assert.ok(!p.join(" ").includes("1200"), "never echoes the value");
  const good = JSON.stringify({ per_email: { count: 4, window_seconds: 1200 }, per_network: { limit: 37, period: 60 } });
  assert.deepEqual(checkJob("staging-live", { ...base, POLYPHONY_FERMATA_SIGN_IN_LIMITS: good }, { placeholders: uses }), []);
});

test("given deploy.yml, the staging job passes POLYPHONY_FERMATA_SIGN_IN_LIMITS from the environment's secrets (D-428), and production's too, production-plan's for its dry run (D-373), and no other job (CAD-0005)", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const job = (name, next) => yml.slice(yml.indexOf(`\n  ${name}:\n`), next ? yml.indexOf(`\n  ${next}:\n`) : undefined);
  assert.match(job("staging", "staging-live"), /\n {10}POLYPHONY_FERMATA_SIGN_IN_LIMITS: \$\{\{ secrets\.POLYPHONY_FERMATA_SIGN_IN_LIMITS \}\}\n/);
  // CAD-0005: production's job passes it too; the jobs that deploy no Worker don't.
  assert.match(job("production", null), /\n {10}POLYPHONY_FERMATA_SIGN_IN_LIMITS: \$\{\{ secrets\.POLYPHONY_FERMATA_SIGN_IN_LIMITS \}\}\n/);
  // D-373, D-428: production-plan holds production's private settings for its dry run before the approval.
  assert.match(job("production-plan", "full-check"), /\n {10}POLYPHONY_FERMATA_SIGN_IN_LIMITS: \$\{\{ secrets\.POLYPHONY_FERMATA_SIGN_IN_LIMITS \}\}\n/);
  for (const [name, next] of [["staging-live", "production-plan"], ["full-check", "production"]]) assert.doesNotMatch(job(name, next), /SIGN_IN_LIMITS/, name);
});

test("given Fermata's config, staging and production run its scheduled() hourly, which sends Owner alert digests and ends stale Pending owner grants (FER-0007 PR 4b, D-331)", () => {
  const read = readJsonc(readFileSync(join(REPO, "edge/workers/fermata/wrangler.jsonc"), "utf8"));
  assert.ok(read.ok);
  for (const env of ["staging", "production"]) {
    const crons = read.value.env?.[env]?.triggers?.crons;
    assert.ok(Array.isArray(crons) && crons.length === 1, `${env}: one cron`);
    assert.match(crons[0], /^\d{1,2} \* \* \* \*$/, `${env}: hourly`);
  }
});
