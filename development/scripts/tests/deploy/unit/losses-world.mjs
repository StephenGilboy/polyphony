// What Cloudflare holds, for the tests of what a deploy does about lost data
// (OPS-0005): real declarations, migrations, keys and signed copies, and a
// stand-in for Cloudflare that a run can be stopped in at any change.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { bindsOtherStores, deployWorkers, readConfigs } from "../../../deploy/lib/workers.mjs";
import { readManifest } from "../../../deploy/lib/generated.mjs";
import { openersOf } from "../../../backup/lib/restore.mjs";
import { componentSigningJwk, newIdentity, publicHalves, recipientEntry, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";
import { DECLARATIONS } from "../../../backup/lib/copies.mjs";
import { findLosses } from "../../../backup/lib/losses.mjs";
import { indexPath, parseSigner, partPath, seal, setIdAt, setTime, sha256, signIndex } from "../../../../../edge/packages/backup/src/index.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
export const ENV = "production";
export const SHA = "a".repeat(40);
export const DAY = 86_400;
export const NIGHT = Date.UTC(2026, 11, 27, 8, 41) / 1000;
export const COMPONENTS = DECLARATIONS.map((d) => d.component);
const ROOT = signingRootOf(ENV, newIdentity());
const VERIFYING = JSON.stringify({ current: publicHalves(ENV, ROOT), accepted: [] });
export const FERMATA = "polyphony-fermata-production";
export const FUGUE = "polyphony-fugue-production";
export const TONIC = "polyphony-tonic-production";
export const REPERTOIRE = "polyphony-repertoire-production";
const MIGRATIONS = {
  fermata: ["0001_fermata_storage.sql"],
  "motif-fugue": ["0001_fugue.sql", "0005_fugue_pages.sql"],
  "motif-repertoire": ["0001_repertoire.sql"],
};
export const configs = readConfigs(REPO, COMPONENTS);
const manifest = readManifest(JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/secrets.json"), "utf8")));
const SEALED = Object.fromEntries(DECLARATIONS.map((d) => [d.component, d.secrets]));

/** GitHub's recovery key for these tests, and what the copies are sealed to. */
export const KEY = newIdentity();
export const RECIPIENT = recipientEntry("github", KEY);
/** What the environment secret POLYPHONY_RECOVERY_KEY holds, spelled out: the bootstrap has stored it like this since OPS-0005 PR 2. */
export const stored = (current, accepted = []) => JSON.stringify({ current: { id: recipientEntry("github", current).id, identity: current }, accepted: accepted.map((k) => ({ id: recipientEntry("github", k).id, identity: k })) });
export const PEPPER = randomBytes(32).toString("base64url");
export const signingKey = (kid) => {
  const { x, d } = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  return JSON.stringify({ kty: "OKP", crv: "Ed25519", kid, x, d });
};
/** The keys each component's data was written with, as its copies hold them. */
export const OLD = {
  fermata: { OWNER_TOTP_KEY: "old-totp-key", OWNER_BACKUP_PEPPER: "old-backup-pepper", SUBJECT_PEPPER: PEPPER },
  "motif-fugue": { FUGUE_INDEX_SIGNING_KEY: signingKey("fugue-index-old") },
  "motif-tonic": { TONIC_SIGNING_KEY: signingKey("tonic-profile-old") },
};
const encode = (part) => new TextEncoder().encode(JSON.stringify(part));
export const sealKeys = (values, to = RECIPIENT) => seal(encode({ v: 1, kind: "secrets", store: "secrets", values }), [to]);
const KEYS = Object.fromEntries(await Promise.all(Object.entries(OLD).map(async ([c, values]) => [c, await sealKeys(values)])));

/** An environment in good health, whose stores a test then loses. Ids are the stores' names with a number. */
export function world() {
  const d1 = new Map();
  const kv = new Map([["tonic-1", new Set(["profile/current", "profile/v/1"])]]);
  const r2 = new Map([
    ["polyphony-fugue-production", { madeAt: NIGHT - 90 * DAY, keys: new Set(["index/current", "posts/a"]) }],
    ["polyphony-backup-production", { madeAt: NIGHT - 90 * DAY, keys: null }],
  ]);
  const ids = { fermata: "fermata-1", "motif-fugue": "fugue-1", "motif-repertoire": "repertoire-1", "motif-tonic": "tonic-1" };
  const workers = new Set(COMPONENTS.map((c) => `polyphony-${c}-production`));
  const files = new Map();
  const seen = { copies: 0, waits: [], calls: [], writes: [], masked: new Set() };
  /** What Cloudflare holds of each Worker: its secrets by name, its tag, and what it is bound to. */
  const held = new Map(COMPONENTS.map((c) => [c, Object.fromEntries(manifest.workers[c].map((r) => [r.name, OLD[c]?.[r.name] ?? "there"]))]));
  const tags = new Map(COMPONENTS.map((c) => [c, "b".repeat(40)]));
  const bound = new Map();
  const values = new Map();
  const w = { d1, kv, r2, ids, workers, files, seen, roster: COMPONENTS, keys: VERIFYING, held, tags, bound, values, answers: [], openers: openersOf({ recoveryKey: stored(KEY) }), components: COMPONENTS, prepared: [], stopBefore: Infinity };
  /** Every change to Cloudflare passes here, so that a test can stop a run before any of them. */
  const write = (what) => {
    if (seen.writes.length === w.stopBefore) throw new Error("the run stopped here");
    seen.writes.push(what);
  };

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
  w.copy = async (component, nights, counts, { resources = {}, keys = KEYS[component], ...over } = {}) => {
    const set = setIdAt(NIGHT - nights * DAY);
    const names = { d1: ids[component], profile: ids[component], posts: "polyphony-fugue-production", clients: "clients-1", safety: "polyphony-fermata-production", ...resources };
    const parts = [];
    const d = DECLARATIONS.find((x) => x.component === component);
    for (const [i, [store, count]] of Object.entries(counts).entries()) {
      const bytes = new TextEncoder().encode(`sealed ${store} ${set}`);
      files.set(partPath(set, component, i, store), bytes);
      parts.push({ store, kind: d.stores.find((s) => s.store === store).kind, resource: names[store], count, bytes: bytes.length, sha256: await sha256(bytes) });
    }
    if (keys !== undefined) {
      files.set(partPath(set, component, parts.length, "secrets"), keys);
      parts.push({ store: "secrets", kind: "secrets", resource: "", count: SEALED[component].length, bytes: keys.length, sha256: await sha256(keys) });
    }
    const index = { v: 1, environment: ENV, component, set, madeAt: setTime(set), commit: "c", sealedTo: ["owner-1", RECIPIENT.id], startedEmpty: [], tooLarge: [], parts, ...over };
    files.set(indexPath(set, component), await signIndex(index, await parseSigner(JSON.stringify(componentSigningJwk(ENV, ROOT, component)))));
    return set;
  };
  /** The same good copies on each of these nights. */
  w.nights = async (...list) => {
    for (const n of list) for (const [c, counts] of Object.entries(FULL)) await w.copy(c, n, counts);
  };

  const under = (keys, prefix) => [...keys].filter((k) => k.startsWith(prefix));
  w.api = {
    liveTag: async (script) => (workers.has(script) ? tags.get(script.slice("polyphony-".length, -"-production".length)) : null),
    workerBindings: async (script) => {
      if (!workers.has(script)) return null;
      const c = script.slice("polyphony-".length, -"-production".length);
      return [...Object.keys(held.get(c)).map((name) => ({ type: "secret_text", name })), ...(bound.get(c) ?? storesOf(c))];
    },
    workerMadeAt: async (script) => (workers.has(script) ? NIGHT - 90 * DAY : null),
    d1Name: async (id) => (d1.has(id) ? "a name" : null),
    d1Rows: async (id, sql) => {
      assert.match(sql, /^SELECT /);
      return d1.get(id).prepare(sql).all();
    },
    d1Batch: async (id, statements) => {
      write(`d1 ${statements.map(([sql]) => sql.split(" ").slice(0, 3).join(" ")).join("; ")}`);
      for (const [sql, params] of statements) d1.get(id).prepare(sql).run(...params);
    },
    kvGet: async (id, key) => (w.answers.length > 0 ? w.answers.shift() : (values.get(`${id}/${key}`) ?? null)),
    kvPut: async (id, key, value) => {
      write(`kv put ${key}`);
      kv.get(id).add(key);
      values.set(`${id}/${key}`, value);
    },
    kvDelete: async (id, key) => {
      write(`kv delete ${key}`);
      kv.get(id).delete(key);
      values.delete(`${id}/${key}`);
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
  const storesOf = (c) => {
    const l = configOf(c);
    return [...(l.d1_databases ?? []).map((b) => ({ type: "d1", name: b.binding, resource: b.database_id })), ...(l.kv_namespaces ?? []).map((b) => ({ type: "kv_namespace", name: b.binding, resource: b.id })), ...(l.r2_buckets ?? []).map((b) => ({ type: "r2_bucket", name: b.binding, resource: b.bucket_name }))];
  };
  w.losses = () => findLosses({ environment: ENV, components: [...w.components, ...w.prepared], prepared: w.prepared, openers: w.openers, configOf, api: w.api, verifyingKeys: w.keys, roster: w.roster, wait: async (ms) => { seen.waits.push(ms); w.settle?.(); } });
  /** A whole deploy. Nothing but reads may happen before the check has passed. */
  w.deploy = async () => {
    const guard = (component, args) => {
      seen.calls.push([component, ...args.slice(0, 2)].join(" "));
      if (args[0] === "secret" && args[1] === "list") return { status: 0, stdout: JSON.stringify(Object.keys(held.get(component)).map((name) => ({ name }))) };
      write([component, ...args.slice(0, 2)].join(" "));
      if (args[0] === "secret") held.set(component, { ...held.get(component), ...JSON.parse(readFileSync(args[2], "utf8")) });
      if (args[0] === "deploy") {
        workers.add(`polyphony-${component}-production`);
        tags.set(component, args.includes("--tag") ? args[args.indexOf("--tag") + 1] : "");
        bound.set(component, storesOf(component));
      }
      return { status: 0, stdout: "" };
    };
    seen.calls = [];
    seen.writes = [];
    return deployWorkers({
      components: w.components, held: w.prepared, prepare: w.prepared, checkStorage: async () => [], env: ENV, sha: SHA, guard, api: w.api, manifest, checkNames: async () => [], checkLosses: w.losses, configs,
      bindsElsewhere: async (c) => bindsOtherStores(configOf(c), await w.api.workerBindings(`polyphony-${c}-production`)),
      claimsSeed: randomBytes(32).toString("base64url"), subjectPepper: PEPPER, ownerEmail: "robin@example.net", ownerTotpSecret: "A".repeat(32), repertoireConfig: { ok: true, value: "{}" }, backupSigningRoot: ROOT,
      turnstileSecrets: { fermata: `0x4${"A".repeat(32)}` }, mask: (v) => seen.masked.add(v),
    });
  };
  w.passes = async () => {
    const { lines, deployed } = await w.deploy();
    assert.deepEqual(deployed.toSorted(), w.components.toSorted());
    return lines.join("\n");
  };
  w.stops = async () => {
    let said = null;
    await assert.rejects(w.deploy(), (e) => {
      said = e.message;
      return true;
    });
    assert.deepEqual([...seen.calls, ...seen.writes], [], "nothing is migrated, deployed, marked or given a key");
    assert.match(said, /^lost data \(OPS-0005\): nothing was migrated or deployed: .* See development\/runbooks\/restore\.md\.$/);
    return said;
  };
  /** A Worker that is gone, with every secret it had. */
  w.loseWorker = (component) => {
    workers.delete(`polyphony-${component}-production`);
    held.set(component, {});
  };
  /** The marker a component carries now, or null. */
  w.marker = (component) => {
    if (component === "motif-tonic") return JSON.parse(values.get(`${ids[component]}/restore-marker`) ?? "null");
    const db = d1.get(ids[component]);
    return db.prepare("SELECT name FROM sqlite_master WHERE name = 'restore_marker'").all().length === 0 ? null : JSON.parse(db.prepare("SELECT marker FROM restore_marker").all()[0].marker);
  };
  return w;
}
export const FULL = { fermata: { d1: 40, clients: 5, safety: 2 }, "motif-fugue": { d1: 20, posts: 3 }, "motif-repertoire": { d1: 30 }, "motif-tonic": { profile: 3 } };
export const emptied = (w, bucket = FUGUE) => w.r2.get(bucket).keys.clear();
export const remade = (w, keys = []) => w.r2.set(FUGUE, { madeAt: NIGHT + DAY / 2, keys: new Set(keys) });
