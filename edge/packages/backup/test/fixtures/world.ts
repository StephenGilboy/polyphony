// A small world to copy: one component's stores, a pair of recovery keys and
// a signing key, all made up in the test.
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { generateX25519Identity, identityToRecipient } from "age-encryption";
import { backup as fermata } from "../../../../workers/fermata/src/shell/backup.ts";
import { backup as fugue } from "../../../../workers/motif-fugue/src/shell/backup.ts";
import { backup as repertoire } from "../../../../workers/motif-repertoire/src/shell/backup.ts";
import { backup as tonic } from "../../../../workers/motif-tonic/src/shell/backup.ts";
import {
  type CopyFile, type CopyIndex, type CopyRequest, type D1Part, type D1Source, type D1Store, type Declaration, type FoundPart, type IndexVerifier, type Part,
  copyComponent, decodePart, open, partPath, planRestore, readD1, setIdAt, sha256, verifyIndex,
} from "../../src/index.ts";

export const COMPONENTS: readonly Declaration[] = [fermata, tonic, fugue, repertoire];
export { fermata, fugue, repertoire, tonic };

export interface Db extends D1Source {
  prepare(sql: string): Bound;
}
interface Bound {
  bind(...values: unknown[]): Bound;
  all(): Promise<{ results: Record<string, unknown>[]; meta: { size_after?: number } }>;
  run(): Promise<unknown>;
}
export interface Kv {
  put(key: string, value: string, options?: { metadata?: unknown; expiration?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}
export interface Bucket {
  put(key: string, value: string | Uint8Array, options?: object): Promise<unknown>;
  delete(key: string): Promise<void>;
}
/** Empties the test KV and bucket: every test puts in what it needs. */
export async function clear(): Promise<void> {
  for (const store of [env["KV"], env["R2"]] as { list(o: object): Promise<{ keys?: { name: string }[]; objects?: { key: string }[] }>; delete(k: string): Promise<void> }[]) {
    for (;;) {
      const page = await store.list({ limit: 1000 });
      const keys = page.keys?.map((k) => k.name) ?? page.objects?.map((o) => o.key) ?? [];
      if (keys.length === 0) break;
      await Promise.all(keys.map((k) => store.delete(k)));
    }
  }
}
export const bound = env as unknown as Record<string, Db>;
export const KV = env["KV"] as unknown as Kv;
export const R2 = env["R2"] as unknown as Bucket;

const DATABASES: Readonly<Record<string, string>> = { fermata: "FERMATA", "motif-fugue": "FUGUE", "motif-repertoire": "REPERTOIRE" };
export const WITH_D1 = COMPONENTS.filter((c) => c.component in DATABASES);

export function d1Of(d: Declaration): D1Store {
  const store = d.stores.find((s) => s.kind === "d1");
  if (store?.kind !== "d1") throw new Error("no D1");
  return store;
}
/** The component's database, migrated, and its empty twin. */
export async function databases(d: Declaration): Promise<{ db: Db; back: Db }> {
  const name = DATABASES[d.component] ?? "";
  const db = bound[name] as Db;
  await applyD1Migrations(db, (env["TEST_MIGRATIONS"] as Record<string, unknown>)[d.component]);
  return { db, back: bound[`${name}_BACK`] as Db };
}
export async function restore(part: D1Part, back: Db): Promise<void> {
  await back.batch(planRestore(part).map((s) => (s.params.length === 0 ? back.prepare(s.sql) : back.prepare(s.sql).bind(...s.params))));
}
export async function rows(db: Db, sql: string, ...params: unknown[]): Promise<Record<string, unknown>[]> {
  const s = db.prepare(sql);
  return (await (params.length === 0 ? s : s.bind(...params)).all()).results;
}
/** Runs `sql` with one trigger out of the way, as the passing of time would have allowed. */
export async function without(db: Db, trigger: string, sql: string): Promise<void> {
  const [t] = await rows(db, "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?", trigger);
  await db.batch([db.prepare(`DROP TRIGGER ${trigger}`), db.prepare(sql), db.prepare(String(t?.["sql"]))]);
}
export const dump = async (d: Declaration, db: Db) => (await readD1(d1Of(d), db)).part;

export const NOW = 1_798_000_000;
export const SET = setIdAt(NOW);

export interface Keys {
  readonly owner: string;
  readonly github: string;
  readonly request: Pick<CopyRequest, "recipients" | "signer">;
  readonly verifier: IndexVerifier;
}
export async function makeKeys(component: string): Promise<Keys> {
  const owner = await generateX25519Identity();
  const github = await generateX25519Identity();
  const pair = (await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"])) as CryptoKeyPair;
  return {
    owner,
    github,
    request: {
      recipients: [{ id: "owner-1", recipient: await identityToRecipient(owner) }, { id: "github-1", recipient: await identityToRecipient(github) }],
      signer: { kid: "backup-1", key: pair.privateKey },
    },
    verifier: { kid: "backup-1", component, key: pair.publicKey },
  };
}

/** A tiny component over the test KV: enough for everything that isn't about one store kind. */
export const TINY: Declaration = {
  component: "tiny",
  stores: [
    { store: "notes", kind: "kv", binding: "KV", prefixes: ["note:"], leftOut: { "word:": "the other store's" } },
    { store: "words", kind: "kv", binding: "KV", prefixes: ["word:"], leftOut: { "note:": "the other store's" } },
  ],
  secrets: ["TINY_KEY"],
  secretsLeftOut: {},
};
export const request = (keys: Keys, over: Partial<CopyRequest> = {}): CopyRequest => ({
  declaration: TINY,
  env: { KV, TINY_KEY: "a-generated-key" },
  resources: { notes: "kv-id-1", words: "kv-id-1" },
  environment: "production",
  commit: "abc1234",
  set: SET,
  now: NOW,
  ...keys.request,
  ...over,
});
export async function collect(r: CopyRequest): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for await (const f of copyComponent(r) as AsyncIterable<CopyFile>) files.set(f.path, f.bytes);
  return files;
}
export async function found(files: ReadonlyMap<string, Uint8Array>): Promise<Map<string, FoundPart>> {
  const out = new Map<string, FoundPart>();
  for (const [path, bytes] of files) out.set(path, { bytes: bytes.length, sha256: await sha256(bytes) });
  return out;
}
export const indexOf = (files: ReadonlyMap<string, Uint8Array>, keys: Keys, component = "tiny", set = SET): Promise<CopyIndex> =>
  verifyIndex(files.get(`sets/${set}/${component}/index.json`) as Uint8Array, [keys.verifier], { environment: "production", component, set });
export async function openPart(files: ReadonlyMap<string, Uint8Array>, index: CopyIndex, store: string, identity: string): Promise<Part> {
  const order = index.parts.findIndex((p) => p.store === store);
  const part = index.parts[order];
  if (part === undefined) throw new Error("no such part");
  return decodePart(await open(files.get(partPath(index.set, index.component, order, store)) as Uint8Array, identity), part);
}
