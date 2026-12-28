// The part of Cloudflare's REST API that a restore uses, in front of real
// local stores, so that the deploy's own client and load run against D1, KV
// and R2 as workerd has them. Shapes from Cloudflare's API reference,
// read 2026-12-27. Pages are kept small, so that lists have several.
import { Buffer } from "node:buffer";

type Row = Record<string, unknown>;
type Statement = { bind(...values: unknown[]): Statement };
type D1 = { prepare(sql: string): Statement; batch(list: Statement[]): Promise<{ success: boolean; results: Row[] }[]> };
type Kv = {
  list(o: object): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
  get(key: string): Promise<string | null>;
  put(key: string, value: string, o: object): Promise<void>;
  delete(key: string): Promise<void>;
};
type R2 = {
  list(o: object): Promise<{ objects: { key: string; size: number; etag: string; uploaded?: Date }[]; truncated: boolean; cursor?: string }>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: Uint8Array, o: object): Promise<unknown>;
};
/** Each store by its id, or by its name for a bucket. */
export type Stores = { d1: Record<string, D1>; kv: Record<string, Kv>; r2: Record<string, { bucket: R2; made: number }> };

const ok = (result: unknown, info?: object) => Response.json({ success: true, errors: [], result, ...(info === undefined ? {} : { result_info: info }) });
const none = () => Response.json({ success: false, errors: [{ code: 10_007 }] }, { status: 404 });

export function cloudflareApi(stores: Stores) {
  const d1 = async (db: D1, rest: string, body: () => { sql?: string; batch?: { sql: string; params: unknown[] }[] }) => {
    if (rest === "") return ok({ name: "a database" });
    const { sql, batch = [{ sql: sql ?? "", params: [] }] } = body();
    const statements = batch.map((s) => (s.params.length === 0 ? db.prepare(s.sql) : db.prepare(s.sql).bind(...s.params)));
    return ok((await db.batch(statements)).map((r) => ({ success: r.success, results: r.results })));
  };
  const kv = async (store: Kv, method: string, rest: string, query: URLSearchParams, body: () => unknown, text: string) => {
    if (rest === "") return ok({ title: "a namespace" });
    if (rest === "/keys") {
      const page = await store.list({ prefix: query.get("prefix") ?? "", limit: 2, cursor: query.get("cursor") ?? undefined });
      return ok(page.keys, { cursor: page.list_complete ? "" : page.cursor });
    }
    if (rest === "/bulk") {
      for (const { key, value, ...o } of body() as { key: string; value: string }[]) await store.put(key, value, o);
      return ok({ unsuccessful_keys: [] });
    }
    if (rest === "/bulk/delete") {
      for (const key of body() as string[]) await store.delete(key);
      return ok({ unsuccessful_keys: [] });
    }
    if (rest === "/bulk/get") return ok({ values: Object.fromEntries(await Promise.all((body() as { keys: string[] }).keys.map(async (k) => [k, await store.get(k)]))) });
    const key = decodeURIComponent(rest.slice("/values/".length));
    if (method === "GET") {
      const value = await store.get(key);
      return value === null ? none() : new Response(value);
    }
    await (method === "PUT" ? store.put(key, text, {}) : store.delete(key));
    return ok(null);
  };
  const r2 = async ({ bucket, made }: Stores["r2"][string], method: string, rest: string, query: URLSearchParams, init: RequestInit) => {
    if (rest === "") return ok({ creation_date: new Date(made * 1000).toISOString() });
    if (rest === "/objects") {
      const page = await bucket.list({ prefix: query.get("prefix") ?? "", limit: 2, cursor: query.get("cursor") ?? undefined });
      return ok(page.objects.map(({ key, size, etag, uploaded }) => ({ key, size, etag, last_modified: uploaded?.toISOString() })), { cursor: page.cursor ?? "", is_truncated: page.truncated });
    }
    const key = decodeURIComponent(rest.slice("/objects/".length));
    if (method === "PUT") {
      const type = new Headers(init.headers).get("content-type");
      await bucket.put(key, init.body as Uint8Array, type === null ? {} : { httpMetadata: { contentType: type } });
      return ok({ key });
    }
    const found = await bucket.get(key);
    return found === null ? none() : new Response(await found.arrayBuffer());
  };
  return async (url: string, init: RequestInit = {}): Promise<Response> => {
    const { pathname, searchParams } = new URL(url);
    const method = init.method ?? "GET";
    const [, kind, id = "", rest = ""] = /^\/client\/v4\/accounts\/[^/]+\/(d1\/database|storage\/kv\/namespaces|r2\/buckets)\/([^/]+)(.*)$/.exec(pathname) ?? [];
    const text = typeof init.body === "string" ? init.body : "";
    const body = () => JSON.parse(text);
    const [db, namespace, bucket] = [stores.d1[id], stores.kv[id], stores.r2[id]];
    if (kind === "d1/database" && db !== undefined) return d1(db, rest, body);
    if (kind === "storage/kv/namespaces" && namespace !== undefined) return kv(namespace, method, rest, searchParams, body, text);
    if (kind === "r2/buckets" && bucket !== undefined) return r2(bucket, method, rest, searchParams, init);
    // No Worker is there either: everything was lost at once.
    return none();
  };
}

/** A bucket that only gives what `files` holds: where the copies are. */
export const shelf = (files: Map<string, Uint8Array>): R2 => ({
  list: async () => ({ objects: [...files].map(([key, b]) => ({ key, size: b.length, etag: "" })), truncated: false }),
  get: async (key) => {
    const found = files.get(key);
    return found === undefined ? null : { arrayBuffer: async () => new Uint8Array(Buffer.from(found)).buffer };
  },
  put: async () => {
    throw new Error("nothing writes to the copies");
  },
});
