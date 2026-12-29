// What Cloudflare holds, for the tests of what a deploy does about lost data
// (OPS-0005): real declarations, migrations, keys and signed copies, and a
// stand-in for Cloudflare that a run can be stopped in at any change.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { bindsOtherStores, deployWorkers, readConfigs } from "../../../deploy/lib/workers.mjs";
import { readManifest } from "../../../deploy/lib/generated.mjs";
import { parsePepper, subjectIdOf } from "../../../deploy/lib/subject.mjs";
import { openersOf } from "../../../backup/lib/restore.mjs";
import { approvedCopies, copiesOutput } from "../../../deploy/lib/plan-digest.mjs";
import { componentSigningJwk, newIdentity, publicHalves, recipientEntry, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";
import { DECLARATIONS } from "../../../backup/lib/copies.mjs";
import { findLosses } from "../../../backup/lib/losses.mjs";
import { indexPath, parseSigner, partPath, readD1, seal, setIdAt, setTime, sha256, signIndex } from "../../../../../edge/packages/backup/src/index.ts";
import { safetyBody, safetyKey } from "../../../../../edge/workers/fermata/src/domain/safety_log/entry.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
export const ENV = "production";
export const SHA = "a".repeat(40);
export const DAY = 86_400;
/** When the last copies were asked for. A real one never has a round minute. */
export const NIGHT = Date.UTC(2026, 11, 27, 8, 41, 36) / 1000;
export const COMPONENTS = DECLARATIONS.map((d) => d.component);
const ROOT = signingRootOf(ENV, newIdentity());
const VERIFYING = JSON.stringify({ current: publicHalves(ENV, ROOT), accepted: [] });
export const FERMATA = "polyphony-fermata-production";
export const FUGUE = "polyphony-fugue-production";
/** The bucket of the environment's copies. */
export const COPIES = "polyphony-backup-production";
export const TONIC = "polyphony-tonic-production";
export const REPERTOIRE = "polyphony-repertoire-production";
const MIGRATIONS = {
  fermata: ["0001_fermata_storage.sql", "0002_sign_in_links.sql", "0003_audit_one_end.sql", "0004_sign_in_link_request.sql", "0005_grants.sql", "0006_owner_grants.sql", "0007_guard_owner_grants.sql", "0008_owner_backup_codes.sql", "0010_retired_refresh_tokens.sql", "0011_lockdown.sql", "0012_retention.sql", "0013_owner_totp_enrolments.sql", "0014_sign_in_volume_alert.sql", "0015_owner_sessions.sql", "0016_owner_confirmations.sql", "0017_owner_held_requests.sql", "0018_owner_notices.sql"],
  "motif-fugue": ["0001_fugue.sql", "0002_fugue_publishing.sql", "0005_fugue_pages.sql"],
  "motif-repertoire": ["0001_repertoire.sql"],
};
export const configs = readConfigs(REPO, COMPONENTS);
const manifest = readManifest(JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/secrets.json"), "utf8")));
const SEALED = Object.fromEntries(DECLARATIONS.map((d) => [d.component, d.secrets]));

/** GitHub's recovery key for these tests, and what the copies are sealed to. */
export const KEY = newIdentity();
export const RECIPIENT = recipientEntry("github", KEY);
const OWNER = recipientEntry("owner", newIdentity());
/** What the environment secret POLYPHONY_RECOVERY_KEY holds, spelled out: the bootstrap has stored it like this since OPS-0005 PR 2. */
export const stored = (current, accepted = []) => JSON.stringify({ current: { id: recipientEntry("github", current).id, identity: current }, accepted: accepted.map((k) => ({ id: recipientEntry("github", k).id, identity: k })) });
export const PEPPER = randomBytes(32).toString("base64url");
const EMAIL = "robin@example.net";
/** The Owner, as the job's own pepper and address name them. */
export const OWNER_SUBJECT = subjectIdOf(parsePepper(PEPPER), EMAIL);
/** The starting secret the job holds (POLYPHONY_OWNER_TOTP_SECRET). */
export const TOTP = "A".repeat(32);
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
const encodeText = (text) => new TextEncoder().encode(text);
/** The few calls of a D1 binding that the reader makes. */
const bindingOf = (db) => ({ prepare: (sql) => ({ sql, all: async () => ({ results: db.prepare(sql).all() }) }), batch: async (list) => list.map(({ sql }) => ({ results: db.prepare(sql).all() })) });
const encode = (part) => new TextEncoder().encode(JSON.stringify(part));
export const sealKeys = (values, to = RECIPIENT) => seal(encode({ v: 1, kind: "secrets", store: "secrets", values }), [to]);
const KEYS = Object.fromEntries(await Promise.all(Object.entries(OLD).map(async ([c, values]) => [c, await sealKeys(values)])));

const pageOf = (list, generation, versions) => `fugue-${list}-index-v1.kid.${Buffer.from(JSON.stringify({ generation, [list]: versions.map((v) => ({ slug: `slug-${v}`, version: v })) })).toString("base64url")}.sig`;
/** A signed index as Fugue stores it, with these versions on it; nothing here checks its signature. */
export const postIndex = (generation, ...versions) => pageOf("posts", generation, versions);
export const pageIndex = (generation, ...versions) => pageOf("pages", generation, versions);
/** What the keyed stores hold in good health. A lost one has another id. */
export const TEXTS = {
  profile: { "profile/current": '{"version":"1"}', "profile/v/1": '{"name":"Robin"}' },
  posts: { "index/current": postIndex(4, "a"), "posts/a": "The first Post." },
  clients: { "client:one": '{"clientId":"one"}' },
};
const mapOf = (texts) => new Map(Object.entries(texts));

/** An environment in good health, whose stores a test then loses. Ids are the stores' names with a number. */
export function world() {
  const d1 = new Map();
  const kv = new Map([["tonic-1", mapOf(TEXTS.profile)], ["clients-1", mapOf(TEXTS.clients)]]);
  const r2 = new Map([
    ["polyphony-fugue-production", { madeAt: NIGHT - 90 * DAY, keys: mapOf(TEXTS.posts) }],
    [FERMATA, { madeAt: NIGHT - 90 * DAY, keys: new Map(), arrived: new Map() }],
    [COPIES, { madeAt: NIGHT - 90 * DAY, keys: null }],
  ]);
  const ids = { fermata: "fermata-1", "motif-fugue": "fugue-1", "motif-repertoire": "repertoire-1", "motif-tonic": "tonic-1", clients: "clients-1" };
  const workers = new Set(COMPONENTS.map((c) => `polyphony-${c}-production`));
  const files = new Map();
  const sealed = new Map();
  const seen = { copies: 0, waits: [], calls: [], writes: [], said: [], masked: new Set() };
  /** What Cloudflare holds of each Worker: its secrets by name, its tag, and what it is bound to. */
  const held = new Map(COMPONENTS.map((c) => [c, Object.fromEntries(manifest.workers[c].map((r) => [r.name, OLD[c]?.[r.name] ?? "there"]))]));
  const tags = new Map(COMPONENTS.map((c) => [c, "b".repeat(40)]));
  const bound = new Map();
  // `beside` is what an object has besides its bytes, by its key; `arrived` when a copy's file was put there, if not on its own night;
  // `outside` how the job reaches Backblaze (findLosses).
  const w = { d1, kv, r2, ids, workers, files, seen, roster: COMPONENTS, keys: VERIFYING, held, tags, bound, answers: [], beside: new Map(), arrived: new Map(), outside: undefined, openers: openersOf({ recoveryKey: stored(KEY) }), components: COMPONENTS, prepared: [], stopBefore: Infinity, totp: TOTP, now: NIGHT + DAY / 2, say: (l) => seen.said.push(l) };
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
  w.database("motif-fugue", "fugue-1", "UPDATE index_state SET generation = 4; INSERT INTO post_history (slug, version, generation, published_at) VALUES ('slug-a', 'a', 4, 1)");
  w.database("motif-repertoire", "repertoire-1", "INSERT INTO lessons (id, record, audience, state) VALUES ('l1', '{}', 'public', 'published')");

  /** One store as it is now, as its Worker would seal it. */
  const partOf = async (component, { store, kind, ...s }) => {
    if (kind === "d1") return (await readD1({ store, kind, ...s }, bindingOf(d1.get(ids[component])))).part;
    const from = kind === "r2" ? r2.get(store === "safety" ? FERMATA : FUGUE).keys : kv.get(store === "clients" ? ids.clients : ids[component]);
    return { v: 1, kind, store, entries: [...from].filter(([k]) => k !== "restore-marker").map(([key, value]) => ({ key, value, ...(kind === "r2" ? w.beside.get(key) : {}) })) };
  };
  /** What a component's store holds now, as a copy of it would. */
  w.part = (component, store) => partOf(component, DECLARATIONS.find((x) => x.component === component).stores.find((s) => s.store === store));
  /** Seals the stores as they are now; every copy from here on holds that. */
  w.seal = async (component) => {
    for (const s of DECLARATIONS.find((x) => x.component === component).stores) sealed.set(`${component}/${s.store}`, await seal(encode(await partOf(component, s)), [RECIPIENT]));
  };
  /** Fermata writes a fact to its safety log, which gets there at `at`. */
  w.log = (fact, at = fact.at) => {
    r2.get(FERMATA).keys.set(safetyKey(fact), safetyBody(fact));
    r2.get(FERMATA).arrived.set(safetyKey(fact), at);
  };

  /** A signed copy of a component as it stood `nights` ago: `counts` by store. */
  w.copy = async (component, nights, counts, { resources = {}, keys = KEYS[component], ...over } = {}) => {
    const set = setIdAt(NIGHT - nights * DAY);
    if (!sealed.has(`${component}/${Object.keys(counts)[0]}`)) await w.seal(component);
    const names = { d1: ids[component], profile: ids[component], posts: "polyphony-fugue-production", clients: ids.clients, safety: "polyphony-fermata-production", ...resources };
    const parts = [];
    const d = DECLARATIONS.find((x) => x.component === component);
    for (const [i, [store, count]] of Object.entries(counts).entries()) {
      const kind = d.stores.find((s) => s.store === store).kind;
      const bytes = count === 0 ? await seal(encode(kind === "d1" ? { v: 1, kind, store, schema: [], tables: [], sequence: [] } : { v: 1, kind, store, entries: [] }), [RECIPIENT]) : sealed.get(`${component}/${store}`);
      files.set(partPath(set, component, i, store), bytes);
      parts.push({ store, kind, resource: names[store], count, bytes: bytes.length, sha256: await sha256(bytes) });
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

  const under = (keys, prefix) => [...keys.keys()].filter((k) => k.startsWith(prefix));
  w.api = {
    liveTag: async (script) => (workers.has(script) ? tags.get(script.slice("polyphony-".length, -"-production".length)) : null),
    workerBindings: async (script) => {
      if (!workers.has(script)) return null;
      const c = script.slice("polyphony-".length, -"-production".length);
      return [...Object.keys(held.get(c)).map((name) => ({ type: "secret_text", name })), ...bound.get(c)];
    },
    workerMadeAt: async (script) => (workers.has(script) ? NIGHT - 90 * DAY : null),
    d1Name: async (id) => (d1.has(id) ? "a name" : null),
    d1Rows: async (id, sql) => {
      assert.match(sql, /^SELECT /);
      return d1.get(id).prepare(sql).all();
    },
    d1Reads: async (id, list) => list.map((sql) => d1.get(id).prepare(sql).all()),
    d1Batch: async (id, statements) => {
      write(`d1 ${statements.map(([sql]) => sql.split(" ").slice(0, 3).join(" ")).join("; ")}`);
      for (const [sql, params] of statements) d1.get(id).prepare(sql).run(...params);
    },
    kvGet: async (id, key) => (id === ids["motif-tonic"] && w.answers.length > 0 ? w.answers.shift() : (kv.get(id).get(key) ?? null)),
    kvPut: async (id, key, value) => {
      write(`kv put ${key}`);
      kv.get(id).set(key, value);
    },
    kvDelete: async (id, key) => {
      write(`kv delete ${key}`);
      kv.get(id).delete(key);
    },
    kvList: async (id) => [...kv.get(id).keys()].map((name) => ({ name })),
    kvGetMany: async (id, keys) => new Map(keys.map((k) => [k, kv.get(id).get(k) ?? null])),
    kvPutMany: async (id, entries) => {
      write(`kv load ${entries.map((e) => e.key).join(" ")}`);
      for (const e of entries) kv.get(id).set(e.key, e.value);
    },
    kvDeleteMany: async (id, keys) => {
      write(`kv empty ${id}`);
      for (const k of keys) kv.get(id).delete(k);
    },
    kvTitle: async (id) => (kv.has(id) ? "a title" : null),
    kvKeys: async (id, prefix) => under(kv.get(id), prefix),
    r2MadeAt: async (name) => r2.get(name)?.madeAt ?? null,
    r2Keys: async (name, prefix) => under(r2.get(name).keys, prefix),
    r2Get: async (name, key) => (name === COPIES ? (files.get(key) ?? null) : r2.get(name).keys.has(key) ? encodeText(r2.get(name).keys.get(key)) : null),
    r2Objects: async (name) => {
      assert.ok(r2.has(name), "Cloudflare refuses to list a bucket that isn't there");
      if (name === COPIES) {
        seen.copies += 1;
        return new Map([...files].map(([k, v]) => [k, { size: v.length, at: w.arrived.get(k) ?? setTime(k.split("/")[1]) + 60 }]));
      }
      return new Map([...r2.get(name).keys].map(([k, v]) => [k, { size: encodeText(v).length, md5: createHash("md5").update(v).digest("hex"), at: r2.get(name).arrived?.get(k) }]));
    },
    r2Put: async (name, key, bytes, contentType) => {
      write(`r2 put ${key}`);
      if (name === COPIES) {
        assert.ok(r2.has(name), "there is no such bucket");
        files.set(key, bytes);
        w.arrived.set(key, NIGHT + DAY);
        return;
      }
      w.beside.set(key, contentType === undefined ? {} : { http: { contentType } });
      r2.get(name).keys.set(key, new TextDecoder().decode(bytes));
    },
  };
  const configOf = (c) => {
    const level = configs[c].env[ENV];
    return {
      d1_databases: level.d1_databases?.map((b) => ({ ...b, database_id: ids[c] })),
      kv_namespaces: level.kv_namespaces?.map((b) => ({ ...b, id: c === "fermata" ? ids.clients : ids[c] })),
      r2_buckets: level.r2_buckets,
    };
  };
  const storesOf = (c) => {
    const l = configOf(c);
    return [...(l.d1_databases ?? []).map((b) => ({ type: "d1", name: b.binding, resource: b.database_id })), ...(l.kv_namespaces ?? []).map((b) => ({ type: "kv_namespace", name: b.binding, resource: b.id })), ...(l.r2_buckets ?? []).map((b) => ({ type: "r2_bucket", name: b.binding, resource: b.bucket_name }))];
  };
  // A Worker keeps the stores it was deployed with when one is replaced.
  for (const c of COMPONENTS) bound.set(c, storesOf(c));
  w.losses = () => findLosses({ environment: ENV, components: [...w.components, ...w.prepared], prepared: w.prepared, openers: w.openers, approved: w.approved, outside: w.outside, passOver: w.passOver, configOf, api: w.api, verifyingKeys: w.keys, roster: w.roster, now: () => w.now, wait: async (ms) => { seen.waits.push(ms); w.settle?.(); } });
  /** What production-plan says and names, which holds no recovery key; its copies are then the approved ones, passed on as the workflow does. */
  w.approve = async () => {
    const mine = [w.openers, w.outside];
    [w.openers, w.approved, w.outside] = [openersOf({ recipients: JSON.stringify([OWNER, RECIPIENT]) }), undefined, w.outside && {}];
    const plan = await w.losses();
    [[w.openers, w.outside], w.approved] = [mine, approvedCopies(copiesOutput(plan.named))];
    return plan;
  };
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
    seen.said = [];
    return deployWorkers({
      components: w.components, held: w.prepared, prepare: w.prepared, checkStorage: async () => [], env: ENV, sha: SHA, guard, api: w.api, manifest, checkNames: async () => [], checkLosses: w.losses, configs,
      bindsElsewhere: async (c) => bindsOtherStores(configOf(c), await w.api.workerBindings(`polyphony-${c}-production`)),
      claimsSeed: randomBytes(32).toString("base64url"), subjectPepper: PEPPER, ownerEmail: EMAIL, ownerTotpSecret: w.totp, repertoireConfig: { ok: true, value: "{}" }, backupSigningRoot: ROOT,
      turnstileSecrets: { fermata: `0x4${"A".repeat(32)}` }, mask: (v) => seen.masked.add(v), say: w.say,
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
  /** A component's KV (Tonic's, or Fermata's as "clients") is replaced by a new, empty one. */
  w.newKv = (name, id) => {
    kv.set(id, new Map());
    ids[name] = id;
  };
  /** The marker a component carries now, or null. */
  w.marker = (component) => {
    if (component === "motif-tonic") return JSON.parse(kv.get(ids[component]).get("restore-marker") ?? "null");
    const db = d1.get(ids[component]);
    return db.prepare("SELECT name FROM sqlite_master WHERE name = 'restore_marker'").all().length === 0 ? null : JSON.parse(db.prepare("SELECT marker FROM restore_marker").all()[0].marker);
  };
  return w;
}
export const FULL = { fermata: { d1: 40, clients: 5, safety: 2 }, "motif-fugue": { d1: 20, posts: 3 }, "motif-repertoire": { d1: 30 }, "motif-tonic": { profile: 3 } };
export const emptied = (w, bucket = FUGUE) => w.r2.get(bucket).keys.clear();
export const remade = (w, texts = {}) => w.r2.set(FUGUE, { madeAt: NIGHT + DAY / 2, keys: mapOf(texts) });
