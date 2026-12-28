// Loading a copy into the stores a component lost (OPS-0005), through
// Cloudflare's API. A load is many requests, and any of them can be the last,
// so the component's restore marker says how far it came: at `loading` the
// next run empties the D1 or KV and loads the same copy again; at `loaded`
// the data was read back and compared, and nothing is ever emptied again.
//
// A key that names others (a pointer) goes in last, after `loaded`: until it
// is there the component serves nothing from that store.
//
// R2 is never emptied, because an old Worker is bound to its bucket by name
// and may write to it meanwhile. What it wrote is kept.
import { createHash } from "node:crypto";
import { BackupError, SCHEMA_SQL, liveEntries, ownTables, planRestore, quoteName, readD1, readKv, undeclaredTables } from "../../../../edge/packages/backup/src/index.ts";
import { MARKER_KEY, MARKER_TABLE, markers } from "./marker.mjs";

/** One request to D1 must end within 30 seconds, so a load is sent in batches this small. */
const BATCH_STATEMENTS = 200;
const BATCH_BYTES = 400_000;
/** KV may go on giving an old answer, so it is asked again until it agrees, this often and this long. */
const ASK_AGAIN_MS = 10_000;
const ASKED_FOR_MS = 120_000;

const utf8 = (text) => new TextEncoder().encode(text);
const isPointer = (s, key) => (s.pointers ?? []).some((p) => p.key === key);
/** The part without the keys that go in last. */
const body = (s, part) => (part.kind === "d1" ? part : { ...part, entries: part.entries.filter((e) => !isPointer(s, e.key)) });

/** What two reads of a store must agree on: a copy lists keys in the store's order and schema rows by rowid, and neither is part of what it holds. */
export function comparable(part, now) {
  const sorted = (list) => list.map((x) => JSON.stringify(x, (_, v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1))) : v))).toSorted();
  if (part.kind === "d1") return [sorted(part.schema.filter((r) => !r.name.startsWith("_cf_"))), part.tables.map((t) => [t.name, t.columns, sorted(t.rows)]), part.sequence];
  return sorted(part.kind === "kv" ? liveEntries(part, now) : part.entries);
}
const same = (a, b, now) => JSON.stringify(comparable(a, now)) === JSON.stringify(comparable(b, now));

const FOREIGN_KEY = /\bREFERENCES\b/i;
/** A definition without its comments and quoted text, which SQLite keeps in it. */
const bare = (sql) => sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, " ");

/** Throws a BackupError for a part this couldn't load whole. Asked before anything is written, since a load that can never end would hold up every deploy. */
export function checkLoadable(s, part) {
  if (part.kind === "d1") {
    planRestore(part);
    const unknown = undeclaredTables(s, part.schema);
    if (unknown.length > 0) throw new BackupError(`its ${s.store} part has a table that isn't declared any more: ${unknown.join(", ")}`);
    const filled = new Set(part.tables.filter((t) => t.rows.length > 0).map((t) => t.name));
    const linked = part.schema.find((r) => filled.has(r.name) && FOREIGN_KEY.test(bare(r.sql ?? "")));
    if (linked !== undefined) throw new BackupError(`its ${s.store} part has rows in ${linked.name}, which has a foreign key, and rows are loaded in batches that could break it`);
  }
  // Cloudflare's API takes an object's type and nothing else that a Worker could have written beside it.
  if (part.kind === "r2" && part.entries.some((e) => e.custom !== undefined || Object.keys(e.http ?? {}).some((k) => k !== "contentType"))) throw new BackupError(`its ${s.store} part has an object with metadata that can't be put back`);
}

/** D1 as the package's own reader asks for it, without the marker, which no declaration names. */
function d1Reader(api, id) {
  const without = (rows) => rows.filter((r) => r.name !== MARKER_TABLE && r.tbl !== MARKER_TABLE);
  return {
    prepare: (sql) => ({ sql, all: async () => ({ results: without(await api.d1Rows(id, sql)) }) }),
    batch: async (list) => (await api.d1Reads(id, list.map((x) => x.sql))).map((rows) => ({ results: without(rows) })),
  };
}

const kvReader = (api, id) => ({
  list: async () => ({ keys: (await api.kvList(id)).filter((k) => k.name !== MARKER_KEY), list_complete: true }),
  get: (key) => (Array.isArray(key) ? api.kvGetMany(id, key) : api.kvGet(id, key)),
});

function batchesOf(statements) {
  const out = [];
  let bytes = 0;
  for (const { sql, params } of statements) {
    const size = utf8(sql).length + params.reduce((n, p) => n + utf8(p).length, 0);
    if (out.length === 0 || out.at(-1).length === BATCH_STATEMENTS || bytes + size > BATCH_BYTES) {
      out.push([]);
      bytes = 0;
    }
    out.at(-1).push([sql, params]);
    bytes += size;
  }
  return out;
}

const seconds = () => Math.floor(Date.now() / 1000);

/** For each kind of store: empty it (an unfinished load only), put a part in, and say whether it holds that part. */
const kinds = {
  d1: {
    async empty(api, id) {
      const schema = await api.d1Rows(id, SCHEMA_SQL);
      const tables = ownTables(schema).filter((t) => t.name !== MARKER_TABLE);
      const drops = [
        ...schema.filter((r) => r.type === "view").map((v) => `DROP VIEW ${quoteName(v.name)}`),
        ...tables.map((t) => `DROP TABLE ${quoteName(t.name)}`),
      ];
      if (drops.length > 0) await api.d1Batch(id, drops.map((sql) => [sql, []]));
    },
    async put(api, id, part) {
      for (const batch of batchesOf(planRestore(part))) await api.d1Batch(id, batch);
    },
    holds: async (api, id, s, part) => same((await readD1(s, d1Reader(api, id))).part, part, 0),
  },
  kv: {
    async empty(api, id) {
      await api.kvDeleteMany(id, (await api.kvList(id)).map((k) => k.name).filter((n) => n !== MARKER_KEY));
    },
    put: (api, id, part) => api.kvPutMany(id, liveEntries(part, seconds())),
    async holds(api, id, s, part) {
      try {
        const now = seconds();
        return same((await readKv(s, kvReader(api, id), now)).part, part, now);
      } catch (e) {
        // A key that is listed and can't be read yet.
        if (e instanceof BackupError) return false;
        throw e;
      }
    },
  },
  r2: {
    empty: async () => {},
    async put(api, name, part) {
      const there = await api.r2Objects(name, "");
      for (const e of part.entries) if (!holdsObject(there, e)) await api.r2Put(name, e.key, utf8(e.value), e.http?.contentType);
    },
    // What else is in the bucket is let be.
    async holds(api, name, _, part) {
      const there = await api.r2Objects(name, "");
      return part.entries.every((e) => holdsObject(there, e));
    },
  },
};
function holdsObject(there, e) {
  const bytes = utf8(e.value);
  const found = there.get(e.key);
  return found?.size === bytes.length && found.md5 === createHash("md5").update(bytes).digest("hex");
}

/** A key's value as text, or null. */
export const readKey = {
  kv: (api, id, key) => api.kvGet(id, key),
  r2: async (api, name, key) => {
    const bytes = await api.r2Get(name, key);
    return bytes === null ? null : new TextDecoder().decode(bytes);
  },
};

async function until(agrees, s, wait) {
  for (let waited = 0; !(await agrees()); waited += ASK_AGAIN_MS) {
    if (s.kind !== "kv" || waited >= ASKED_FOR_MS) throw new Error(`its ${s.store} store doesn't hold what the copy does`);
    await wait(ASK_AGAIN_MS);
  }
}

/** Each pointer the store hasn't got. One that is there is newer, or this copy's own from an earlier run. */
async function putPointers(api, { s, resource, part }, wait) {
  for (const e of part.entries.filter((x) => isPointer(s, x.key))) {
    const read = () => readKey[s.kind](api, resource, e.key);
    if ((await read()) !== null) continue;
    await kinds[s.kind].put(api, resource, { ...part, entries: [e] });
    await until(async () => (await read()) === e.value, s, wait);
  }
}

/**
 * Does what a component's restore has left to do up to its migrations.
 * `marker` is the one written already, at `at`; `stores` those it names,
 * each { s (its declaration), resource, part }; `again` whether an earlier
 * run may have left something there.
 */
export async function loadStores({ component, from, api, wait, at, marker, again, stores }) {
  try {
    if (marker.stage === "loading") {
      for (const { s, resource } of stores) if (again) await kinds[s.kind].empty(api, resource);
      for (const { s, resource, part } of stores) await kinds[s.kind].put(api, resource, body(s, part));
      for (const { s, resource, part } of stores) await until(() => kinds[s.kind].holds(api, resource, s, body(s, part)), s, wait);
      await markers(api).update(at, { ...marker, stage: "loaded" });
    }
    for (const x of stores) if (x.s.kind !== "d1") await putPointers(api, x, wait);
  } catch (e) {
    throw new Error(`${component}: its restore from ${from} stopped: ${e.message}. Its marker is in place and no Worker was deployed; run the deploy again to go on from the same copy`);
  }
}
