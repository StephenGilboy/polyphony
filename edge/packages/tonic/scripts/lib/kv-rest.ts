// The Cloudflare KV REST API, as the publish command uses it (TON-0003):
// find a namespace by title, read a value and its metadata, write with
// metadata, delete, list by prefix. A 429 is retried with backoff; every
// call has a deadline. Errors carry the step and the HTTP status, never a
// header, URL query, body or key value. A 401 or 403 is a credential error:
// the KV token expired or was revoked (D-232). The fetch is passed in, so
// tests run it against real local KV.

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const API = "https://api.cloudflare.com/client/v4/accounts";
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
/** How long one call may take. */
export const CALL_DEADLINE_MS = 15_000;
/** How many times a rate-limited call is tried. */
const ATTEMPTS = 5;
const PAGE = 100;
const MAX_PAGES = 50;

/** The KV token was refused: expired or revoked. */
export class KvCredentialError extends Error {
  readonly step: string;
  readonly status: number;
  constructor(step: string, status: number) {
    super(`${step}: Cloudflare answered ${status}`);
    this.step = step;
    this.status = status;
  }
}

/** Any other failure of a KV call. */
export class KvError extends Error {
  readonly step: string;
  readonly status: number | null;
  constructor(step: string, status: number | null) {
    super(status === null ? `${step}: the call failed` : `${step}: Cloudflare answered ${status}`);
    this.step = step;
    this.status = status;
  }
}

export type KvValue = { readonly bytes: Uint8Array<ArrayBuffer>; readonly metadata: unknown };

export interface KvStore {
  get(key: string): Promise<Uint8Array<ArrayBuffer> | null>;
  /** The value and its metadata (two calls; the caller verifies they agree). */
  getWithMetadata(key: string): Promise<KvValue | null>;
  put(key: string, value: Uint8Array, metadata?: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

export type KvOptions = {
  readonly fetch: Fetch;
  readonly accountId: string;
  readonly token: string;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly deadlineMs?: number;
};

export function isAccountId(s: unknown): s is string {
  return typeof s === "string" && ACCOUNT_ID.test(s);
}

function client(o: KvOptions) {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = o.deadlineMs ?? CALL_DEADLINE_MS;
  return async (step: string, path: string, init: RequestInit = {}, okMissing = false): Promise<Response | null> => {
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await o.fetch(`${API}/${o.accountId}/storage/kv/namespaces${path}`, {
          ...init,
          headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${o.token}` },
          signal: AbortSignal.timeout(deadline),
        });
      } catch {
        // The error may carry the request; only the step is kept.
        throw new KvError(step, null);
      }
      if (res.status === 401 || res.status === 403) {
        await res.body?.cancel();
        throw new KvCredentialError(step, res.status);
      }
      if (res.status === 429 && attempt < ATTEMPTS) {
        await res.body?.cancel();
        const after = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 30) * 1000 : 1000 * 2 ** (attempt - 1));
        continue;
      }
      if (okMissing && res.status === 404) {
        await res.body?.cancel();
        return null;
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new KvError(step, res.status);
      }
      return res;
    }
  };
}

async function json(res: Response, step: string): Promise<{ result?: unknown; result_info?: unknown; success?: unknown }> {
  try {
    return (await res.json()) as { result?: unknown };
  } catch {
    throw new KvError(step, res.status);
  }
}

/**
 * The namespace titled `title`, refused unless exactly one has it. Returns
 * a store over it.
 */
export async function openNamespace(o: KvOptions, title: string): Promise<KvStore> {
  const call = client(o);
  const found: string[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await call("list namespaces", `?per_page=${PAGE}&page=${page}`);
    const body = await json(res as Response, "list namespaces");
    const list = body.result;
    if (!Array.isArray(list)) throw new KvError("list namespaces", null);
    for (const n of list as { id?: unknown; title?: unknown }[]) if (n.title === title && typeof n.id === "string") found.push(n.id);
    if (list.length < PAGE) break;
    if (page === MAX_PAGES) throw new KvError("list namespaces: too many pages", null);
  }
  if (found.length !== 1) throw new KvError(`namespace ${title}: ${found.length === 0 ? "not found" : "more than one has that title"}`, null);
  const ns = found[0] as string;
  const k = (key: string) => `/${ns}/${"values"}/${encodeURIComponent(key)}`;
  const get = async (key: string): Promise<Uint8Array<ArrayBuffer> | null> => {
    const res = await call(`read ${key}`, k(key), {}, true);
    return res === null ? null : new Uint8Array(await res.arrayBuffer());
  };
  return {
    get,
    getWithMetadata: async (key) => {
      const bytes = await get(key);
      if (bytes === null) return null;
      const res = await call(`read metadata of ${key}`, `/${ns}/metadata/${encodeURIComponent(key)}`, {}, true);
      const metadata = res === null ? null : ((await json(res, `read metadata of ${key}`)).result ?? null);
      return { bytes, metadata };
    },
    put: async (key, value, metadata) => {
      const form = new FormData();
      form.set("value", new Blob([value as Uint8Array<ArrayBuffer>]));
      if (metadata !== undefined) form.set("metadata", JSON.stringify(metadata));
      await call(`write ${key}`, k(key), { method: "PUT", body: form });
    },
    delete: async (key) => {
      await call(`delete ${key}`, k(key), { method: "DELETE" }, true);
    },
    list: async (prefix) => {
      const names: string[] = [];
      let cursor = "";
      for (let page = 0; page < MAX_PAGES; page++) {
        const q = new URLSearchParams({ prefix, limit: "1000", ...(cursor ? { cursor } : {}) });
        const body = await json((await call(`list ${prefix}`, `/${ns}/keys?${q}`)) as Response, `list ${prefix}`);
        if (!Array.isArray(body.result)) throw new KvError(`list ${prefix}`, null);
        for (const r of body.result as { name?: unknown }[]) if (typeof r.name === "string") names.push(r.name);
        cursor = String((body.result_info as { cursor?: unknown } | undefined)?.cursor ?? "");
        if (cursor === "") return names;
      }
      throw new KvError(`list ${prefix}: too many pages`, null);
    },
  };
}
