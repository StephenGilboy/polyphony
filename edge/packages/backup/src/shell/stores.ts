// Reading each kind of store whole, from inside the Worker that owns it.
import { type D1Store, type KeyedStore, isCopied } from "../domain/declaration.ts";
import { COLUMNS_SQL, type ColumnRow, type D1Part, SCHEMA_SQL, type SchemaRow, countRows, measureSql, planDump, tableRows } from "../domain/d1.ts";
import { BackupError, TooLarge } from "../domain/error.ts";
import { KV_MIN_SECONDS, type KvEntry, type KvPart, type R2Entry, type R2Part } from "../domain/part.ts";

// The parts of workerd's bindings a copy uses, declared here rather than
// pulling in @cloudflare/workers-types. All of them only read.
export interface D1Result {
  readonly results: readonly Readonly<Record<string, unknown>>[];
}
export interface D1Source {
  prepare(sql: string): { all(): Promise<D1Result> };
  batch(statements: unknown[]): Promise<D1Result[]>;
}
export interface KvSource {
  list(options: { cursor?: string }): Promise<{
    readonly keys: readonly { readonly name: string; readonly expiration?: number; readonly metadata?: unknown }[];
    readonly list_complete: boolean;
    readonly cursor?: string;
  }>;
  get(key: string, type: "text"): Promise<string | null>;
  get(keys: string[], type: "text"): Promise<ReadonlyMap<string, string | null>>;
}
interface R2Meta {
  readonly key: string;
  readonly size: number;
  readonly httpMetadata?: Readonly<Record<string, unknown>>;
  readonly customMetadata?: Readonly<Record<string, string>>;
}
export interface R2Source {
  list(options: { cursor?: string }): Promise<{ readonly objects: readonly R2Meta[]; readonly truncated: boolean; readonly cursor?: string }>;
  get(key: string): Promise<(R2Meta & { arrayBuffer(): Promise<ArrayBuffer> }) | null>;
}

/**
 * The most a store may hold to be read in one go, and when to start saying
 * so. A Worker has 128 MB, shared with the requests it is serving, and a
 * store is held about five times over while it is encoded and sealed.
 */
export const READ_BYTES = 8 * 1024 * 1024;
export const WARN_BYTES = READ_BYTES / 2;
/** What one value costs in memory beyond its own bytes, in the same measure: many small rows weigh more than their text. */
export const CELL_BYTES = 32;
/** The same for one KV key, whose metadata comes with it. */
const ENTRY_BYTES = 256;
/** An R2 object costs a read of its own, and a Worker may make 10,000 in one run: this many bytes each stops a copy short of that. */
const OBJECT_BYTES = 1024;
const KV_AT_ONCE = 100;
const R2_AT_ONCE = 6;

export interface Read<P> {
  readonly part: P;
  readonly count: number;
  /** The store is over half the most a copy can read. */
  readonly nearLimit: boolean;
}

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

/** Adds up what was read and stops before it can exhaust the Worker. */
function meter(store: string) {
  let total = 0;
  return {
    add(bytes: number) {
      total += bytes;
      if (total > READ_BYTES) throw new TooLarge(`${store}: too large to copy in one read`);
    },
    nearLimit: () => total > WARN_BYTES,
  };
}

function utf8(store: string, key: string, bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new BackupError(`${store}: an object under ${key.split("/")[0]}/ is not text`);
  }
}

/** One consistent picture: a batch is one transaction, and it reads the schema again. */
export async function readD1(store: D1Store, db: D1Source): Promise<Read<D1Part>> {
  const first = await db.prepare(SCHEMA_SQL).all();
  const size = meter(store.store);
  const schema = first.results as unknown as SchemaRow[];
  const columns = (await db.prepare(COLUMNS_SQL).all()).results as unknown as ColumnRow[];
  const plan = planDump(store, schema, columns);
  const measured = (await db.prepare(measureSql(plan, CELL_BYTES)).all()).results[0]?.["measured"];
  if (typeof measured !== "number") throw new BackupError(`${store.store}: its size could not be measured`);
  size.add(measured);
  const sql = [SCHEMA_SQL, COLUMNS_SQL, ...plan.tables.map((t) => t.sql), ...(plan.hasSequence ? ["SELECT name, CAST(seq AS TEXT) AS seq FROM sqlite_sequence ORDER BY rowid"] : [])];
  const results = (await db.batch(sql.map((s) => db.prepare(s)))).map((r) => r.results);
  if (JSON.stringify(results.slice(0, 2)) !== JSON.stringify([schema, columns])) throw new BackupError(`${store.store}: its tables changed during the copy`);
  const tables = plan.tables.map((t, i) => tableRows(t, results[i + 2] ?? []));
  const sequence = plan.hasSequence ? (results.at(-1) ?? []).map((r): [string, string] => [String(r["name"]), String(r["seq"])]) : [];
  return { part: { v: 1, kind: "d1", store: store.store, schema, tables, sequence }, count: countRows(store, tables), nearLimit: size.nearLimit() };
}

/** What a store's pointers said before its keys were listed, so a later write can't leave them naming something the copy lacks. */
async function readPointers(store: KeyedStore, get: (key: string) => Promise<string | null>) {
  const values = new Map<string, string>();
  const targets = new Set<string>();
  for (const p of store.pointers ?? []) {
    const value = await get(p.key);
    if (value === null) continue;
    values.set(p.key, value);
    for (const t of p.targets(value)) targets.add(t);
  }
  return { values, targets };
}

function checkPointers(store: KeyedStore, read: Awaited<ReturnType<typeof readPointers>>, copied: ReadonlySet<string>) {
  for (const key of [...read.values.keys(), ...read.targets]) if (!copied.has(key)) throw new BackupError(`${store.store}: something its pointer names is not in the copy`);
  for (const p of store.pointers ?? []) if (copied.has(p.key) && !read.values.has(p.key)) throw new BackupError(`${store.store}: its pointer appeared during the copy`);
}

/** Lists the whole store, not only what is copied, so a new kind of key fails the copy instead of being left out in silence. */
export async function readKv(store: KeyedStore, kv: KvSource, now: number): Promise<Read<KvPart>> {
  const size = meter(store.store);
  const pointers = await readPointers(store, (key) => kv.get(key, "text"));
  const entries: KvEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list(cursor === undefined ? {} : { cursor });
    const copied = page.keys.filter((k) => isCopied(store, k.name));
    for (let i = 0; i < copied.length; i += KV_AT_ONCE) {
      const keys = copied.slice(i, i + KV_AT_ONCE);
      const values = await kv.get(keys.map((k) => k.name), "text");
      for (const k of keys) {
        const value = pointers.values.get(k.name) ?? values.get(k.name) ?? null;
        if (value === null) {
          // A key can run out between the list and the read; any other null is a read that failed.
          if (k.expiration !== undefined && k.expiration <= now + KV_MIN_SECONDS) continue;
          throw new BackupError(`${store.store}: a listed key could not be read`);
        }
        size.add(utf8Bytes(value));
        size.add(ENTRY_BYTES + k.name.length + (k.metadata == null ? 0 : JSON.stringify(k.metadata).length));
        entries.push({ key: k.name, value, ...(k.metadata == null ? {} : { metadata: k.metadata }), ...(k.expiration === undefined ? {} : { expiration: k.expiration }) });
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor !== undefined);
  checkPointers(store, pointers, new Set(entries.map((e) => e.key)));
  return { part: { v: 1, kind: "kv", store: store.store, entries }, count: entries.length, nearLimit: size.nearLimit() };
}

/** Lists the whole bucket, for the same reason. */
export async function readR2(store: KeyedStore, bucket: R2Source): Promise<Read<R2Part>> {
  const size = meter(store.store);
  const text = async (key: string) => {
    const o = await bucket.get(key);
    return o === null ? null : { o, value: utf8(store.store, key, await o.arrayBuffer()) };
  };
  const pointers = await readPointers(store, async (key) => (await text(key))?.value ?? null);
  const entries: R2Entry[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list(cursor === undefined ? {} : { cursor });
    const copied = page.objects.filter((o) => isCopied(store, o.key));
    for (const o of copied) size.add(o.size + OBJECT_BYTES);
    for (let i = 0; i < copied.length; i += R2_AT_ONCE) {
      const read = await Promise.all(copied.slice(i, i + R2_AT_ONCE).map((o) => text(o.key)));
      for (const r of read) {
        // Removed since the list; a pointer that names it is caught below.
        if (r === null) continue;
        const http = Object.entries(r.o.httpMetadata ?? {}).filter(([, v]) => v !== undefined);
        if (http.some(([, v]) => typeof v !== "string")) throw new BackupError(`${store.store}: an object has metadata this can't copy`);
        const custom = r.o.customMetadata ?? {};
        entries.push({
          key: r.o.key,
          value: pointers.values.get(r.o.key) ?? r.value,
          ...(http.length === 0 ? {} : { http: Object.fromEntries(http) as Record<string, string> }),
          ...(Object.keys(custom).length === 0 ? {} : { custom }),
        });
      }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  checkPointers(store, pointers, new Set(entries.map((e) => e.key)));
  return { part: { v: 1, kind: "r2", store: store.store, entries }, count: entries.length, nearLimit: size.nearLimit() };
}
