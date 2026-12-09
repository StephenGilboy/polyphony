// A stand-in for the Cloudflare KV REST endpoints the publish command uses,
// backed by the Workers pool's real local KV namespaces (D-27: real local
// storage; only the HTTP edge is emulated). It records every call, can
// refuse a token (401) or answer one call with a chosen status, and can run
// a hook just before a write lands, for races and interrupted runs.
import type { Kv } from "./fixtures.ts";

export type Call = { readonly method: string; readonly key: string | null; readonly namespace: string | null; readonly authorization: string };

export type FakeApi = {
  readonly fetch: typeof fetch;
  readonly calls: Call[];
  /** Tokens answered with 401 from now on. */
  readonly revoked: Set<string>;
  /** Answer the next call matching `match` with `status` instead (once). */
  failNext(match: (c: Call) => boolean, status: number): void;
  /** Run `hook` before the next write matching `match` lands (once); a throw aborts that write. */
  beforeWrite(match: (c: Call) => boolean, hook: () => Promise<void>): void;
  writes(): Call[];
};

const BASE = "https://api.cloudflare.com/client/v4/accounts/";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function fakeKvApi(account: string, byTitle: Record<string, Kv>): FakeApi {
  const ids = Object.keys(byTitle).map((title, i) => ({ id: `ns${i}${"0".repeat(29)}`.slice(0, 32), title }));
  const byId = new Map(ids.map((n) => [n.id, byTitle[n.title] as Kv]));
  const calls: Call[] = [];
  const revoked = new Set<string>();
  const failures: { match: (c: Call) => boolean; status: number }[] = [];
  const hooks: { match: (c: Call) => boolean; hook: () => Promise<void> }[] = [];
  const isWrite = (m: string) => m === "PUT" || m === "DELETE";

  const handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (!url.href.startsWith(`${BASE}${account}/storage/kv/namespaces`)) return json(404, { success: false });
    const rest = url.pathname.slice(`/client/v4/accounts/${account}/storage/kv/namespaces`.length);
    const m = /^\/([^/]+)\/(values|metadata)\/(.+)$/.exec(rest) ?? /^\/([^/]+)\/(keys)$/.exec(rest);
    const namespace = m?.[1] ?? null;
    const key = m?.[3] !== undefined ? decodeURIComponent(m[3]) : null;
    const call: Call = { method: request.method, key, namespace, authorization: request.headers.get("authorization") ?? "" };
    calls.push(call);
    const token = call.authorization.replace(/^Bearer /, "");
    if (revoked.has(token)) return json(401, { success: false, errors: [{ code: 10000, message: "Authentication error" }] });
    const f = failures.findIndex((x) => x.match(call));
    if (f >= 0) {
      const [{ status }] = failures.splice(f, 1) as [{ status: number }];
      return json(status, { success: false, errors: [{ code: status, message: "injected" }] });
    }
    if (isWrite(call.method)) {
      const h = hooks.findIndex((x) => x.match(call));
      if (h >= 0) {
        const [{ hook }] = hooks.splice(h, 1) as [{ hook: () => Promise<void> }];
        await hook();
      }
    }
    if (rest === "" || rest === "/") {
      if (request.method !== "GET") return json(405, { success: false });
      const page = Number(url.searchParams.get("page") ?? "1");
      const per = Number(url.searchParams.get("per_page") ?? "20");
      const slice = ids.slice((page - 1) * per, page * per);
      return json(200, { success: true, result: slice, result_info: { page, per_page: per, count: slice.length, total_count: ids.length } });
    }
    const kv = namespace === null ? undefined : byId.get(namespace);
    if (kv === undefined) return json(404, { success: false, errors: [{ code: 10013, message: "namespace not found" }] });
    if (m?.[2] === "keys") {
      const prefix = url.searchParams.get("prefix") ?? undefined;
      const list = await kv.list(prefix === undefined ? {} : { prefix });
      return json(200, { success: true, result: list.keys.map((k) => ({ name: k.name })), result_info: { count: list.keys.length, cursor: "" } });
    }
    if (key === null) return json(404, { success: false });
    if (m?.[2] === "metadata") {
      const r = await kv.getWithMetadata(key, "arrayBuffer");
      if (r.value === null) return json(404, { success: false, errors: [{ code: 10009, message: "key not found" }] });
      return json(200, { success: true, result: r.metadata ?? null });
    }
    if (request.method === "GET") {
      const v = await kv.get(key, "arrayBuffer");
      if (v === null) return json(404, { success: false, errors: [{ code: 10009, message: "key not found" }] });
      return new Response(v, { status: 200, headers: { "content-type": "application/octet-stream" } });
    }
    if (request.method === "DELETE") {
      await kv.delete(key);
      return json(200, { success: true, result: null });
    }
    if (request.method === "PUT") {
      const type = request.headers.get("content-type") ?? "";
      if (type.startsWith("multipart/form-data")) {
        const form = await request.formData();
        const value = form.get("value");
        const meta = form.get("metadata");
        const bytes = value instanceof File ? new Uint8Array(await value.arrayBuffer()) : new TextEncoder().encode(String(value ?? ""));
        await kv.put(key, bytes, typeof meta === "string" ? { metadata: JSON.parse(meta) as unknown } : {});
      } else {
        await kv.put(key, new Uint8Array(await request.arrayBuffer()));
      }
      return json(200, { success: true, result: null });
    }
    return json(405, { success: false });
  };

  return {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => handle(new Request(input, init))) as typeof fetch,
    calls,
    revoked,
    failNext: (match, status) => {
      failures.push({ match, status });
    },
    beforeWrite: (match, hook) => {
      hooks.push({ match, hook });
    },
    writes: () => calls.filter((c) => isWrite(c.method)),
  };
}
