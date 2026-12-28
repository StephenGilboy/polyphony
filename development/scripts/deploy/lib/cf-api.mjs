// The few Cloudflare API reads the deploy needs (INFRA-0004): a Worker's live
// tag, bound resources' real names (FU-105), the workers.dev subdomain and a
// Worker's live version ids (its preview URL, OPS-0003), and whether the job's
// token can read notification policies (OPS-0004's pre-flight). For the daily
// check of the backups (OPS-0005): when a Worker was first made, and what an R2
// bucket holds; and for the deploy's own check for lost data, whether a store is there and
// what is in it. And its few
// writes: a batch of bound statements on a D1 database (staging's seed, REP-0007;
// a restore, OPS-0005), and for a restore KV keys and R2 objects too. When Cloudflare
// says there were too many requests, it waits as long as it is told and asks again.
// Errors carry the status and a path with the account id redacted, never the
// token or the id.
import { liveSourceFrom, liveTagFrom } from "./workers.mjs";

/** The most keys one bulk request may hold. A copy holds 8 MB at most, far below what one may weigh. */
const KV_AT_ONCE = 10_000;
const BASE = "https://api.cloudflare.com/client/v4";

/** Cloudflare blocks a token for up to five minutes; anything longer isn't its limit on requests. */
const LONGEST_WAIT_SECONDS = 330;
const ASKED_AT_MOST = 4;

export function cfApi({ token, accountId, fetchImpl = globalThis.fetch, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
  if (!token || !accountId) throw new Error("the Cloudflare API needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID");
  const enc = encodeURIComponent;
  /** Every request. A refused one did nothing, so it is safe to send again. */
  async function call(path, { headers, ...init } = {}) {
    for (let asked = 1; ; asked += 1) {
      const res = await fetchImpl(`${BASE}/accounts/${enc(accountId)}${path}`, { ...init, headers: { ...headers, Authorization: `Bearer ${token}` } });
      if (res.status !== 429 || asked === ASKED_AT_MOST) return res;
      const seconds = Number(res.headers?.get("retry-after"));
      await wait(1000 * (seconds > 0 ? Math.min(seconds, LONGEST_WAIT_SECONDS) : 60));
    }
  }
  async function get(path) {
    const res = await call(path);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Cloudflare API GET /accounts/<account>${path} answered ${res.status}`);
    return res.json();
  }
  /** A list's pages. Cloudflare may give an empty one and a cursor to more. */
  async function* pagesOf(path) {
    let cursor = "";
    for (;;) {
      const page = await get(`${path}${cursor === "" ? "" : `&cursor=${enc(cursor)}`}`);
      if (!Array.isArray(page?.result)) throw new Error(`Cloudflare API GET /accounts/<account>${path} gave no list`);
      yield page.result;
      // R2 says when a list is complete; KV only gives no cursor.
      const next = page.result_info?.is_truncated === false ? "" : (page.result_info?.cursor ?? "");
      if (next === "") return;
      if (next === cursor) throw new Error(`Cloudflare API GET /accounts/<account>${path} gave the same page twice`);
      cursor = next;
    }
  }
  /** The first page of a list that has anything on it. */
  async function someOf(path) {
    for await (const page of pagesOf(path)) if (page.length > 0) return page;
    return [];
  }
  /** Sends JSON and gives the answer's result; throws unless Cloudflare says it worked. */
  async function send(method, path, body) {
    const res = await call(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => null);
    if (!res.ok || answer?.success !== true) throw new Error(`Cloudflare API ${method} /accounts/<account>${path} answered ${res.status}`);
    return answer.result;
  }
  /** Many KV keys written or deleted at once. Cloudflare may leave some out and say so; their names aren't for a log. */
  async function kvMany(method, path, all) {
    for (let i = 0; i < all.length; i += KV_AT_ONCE) {
      const left = (await send(method, path, all.slice(i, i + KV_AT_ONCE)))?.unsuccessful_keys?.length ?? 0;
      if (left > 0) throw new Error(`Cloudflare API ${method} /accounts/<account>${path} left out ${left} of the keys`);
    }
  }
  const objectPath = (bucket, key) => `/r2/buckets/${enc(bucket)}/objects/${key.split("/").map(enc).join("/")}`;
  /** One KV key's value: read, put or deleted. */
  const kvValue = async (id, key, init = {}) => {
    const path = `/storage/kv/namespaces/${enc(id)}/values/${enc(key)}`;
    const method = init.method ?? "GET";
    const res = await call(path, init);
    if (method === "GET" && res.status === 404) return null;
    if (!res.ok) throw new Error(`Cloudflare API ${method} /accounts/<account>${path} answered ${res.status}`);
    return res.text();
  };
  /** Asks D1's query endpoint, and throws unless each of `count` statements succeeded. */
  async function d1Query(id, query, count) {
    const path = `/d1/database/${enc(id)}/query`;
    const res = await call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(query) });
    const body = await res.json().catch(() => null);
    const codes = (Array.isArray(body?.errors) ? body.errors : []).map((e) => e?.code).filter(Number.isInteger);
    const said = codes.length > 0 ? ` (Cloudflare error ${codes.join(", ")})` : "";
    if (!res.ok) throw new Error(`Cloudflare API POST /accounts/<account>${path} answered ${res.status}${said}`);
    const results = Array.isArray(body?.result) ? body.result : [];
    const failed = results.findIndex((r) => r?.success !== true);
    if (body?.success !== true || results.length !== count || failed >= 0) {
      throw new Error(`Cloudflare API POST /accounts/<account>${path} did not run every statement${failed >= 0 ? ` (statement ${failed + 1} of ${count})` : ""}${said}`);
    }
    return results;
  }
  return {
    async liveTag(script) {
      const d = await get(`/workers/scripts/${enc(script)}/deployments`);
      if (d === null) return null;
      const id = d?.result?.deployments?.[0]?.versions?.length === 1 ? d.result.deployments[0].versions[0].version_id : null;
      const v = id ? await get(`/workers/scripts/${enc(script)}/versions/${enc(id)}`) : null;
      return liveTagFrom(d, () => v);
    },
    /** The live version's source fingerprint (FER-0007 PR 6a), or null. */
    async liveSource(script) {
      const d = await get(`/workers/scripts/${enc(script)}/deployments`);
      if (d === null) return null;
      const id = d?.result?.deployments?.[0]?.versions?.length === 1 ? d.result.deployments[0].versions[0].version_id : null;
      const v = id ? await get(`/workers/scripts/${enc(script)}/versions/${enc(id)}`) : null;
      return liveSourceFrom(d, () => v);
    },
    /** The version ids of a Worker's newest deployment; null when the Worker doesn't exist. */
    async liveVersionIds(script) {
      const d = await get(`/workers/scripts/${enc(script)}/deployments`);
      if (d === null) return null;
      return (d?.result?.deployments?.[0]?.versions ?? []).map((v) => String(v.version_id));
    },
    /** When a Worker was first made, in Unix seconds; null when there is none. */
    async workerMadeAt(script) {
      const found = (await get("/workers/scripts"))?.result?.find((w) => w?.id === script);
      if (found === undefined) return null;
      const at = Date.parse(found.created_on);
      if (Number.isNaN(at)) throw new Error(`Cloudflare API GET /accounts/<account>/workers/scripts gave no created_on for ${script}`);
      return Math.floor(at / 1000);
    },
    /**
     * What a Worker's live version is bound to: each binding's type and name, and a store's id or a bucket's name.
     * A secret's value is never in the answer. Null when there is no such Worker. (The Worker's own settings hold
     * the same, but Cloudflare calls that request deprecated.)
     */
    async workerBindings(script) {
      const path = `/workers/scripts/${enc(script)}`;
      const d = await get(`${path}/deployments`);
      if (d === null) return null;
      const versions = await Promise.all((d.result?.deployments?.[0]?.versions ?? []).map((v) => get(`${path}/versions/${enc(v.version_id)}`)));
      if (versions.length === 0 || versions.some((v) => !v?.result?.resources)) throw new Error(`Cloudflare API GET /accounts/<account>${path}/versions gave no live version`);
      return versions.flatMap((v) => v.result.resources.bindings ?? []).map((b) => ({ type: b.type, name: b.name, resource: { d1: b.database_id ?? b.id, kv_namespace: b.namespace_id, r2_bucket: b.bucket_name }[b.type] }));
    },
    /** Every object under a prefix, by key, with its size. */
    async r2List(bucket, prefix) {
      return new Map([...(await this.r2Objects(bucket, prefix))].map(([key, o]) => [key, o.size]));
    },
    /** The same, each with the MD5 of its bytes as well (its etag, as everything here is written in one piece), and when it arrived, in Unix seconds, if Cloudflare says. */
    async r2Objects(bucket, prefix) {
      const out = new Map();
      for await (const page of pagesOf(`/r2/buckets/${enc(bucket)}/objects?per_page=1000&prefix=${enc(prefix)}`)) for (const o of page) out.set(o.key, { size: Number(o.size), md5: o.etag, ...(Number.isNaN(Date.parse(o.last_modified)) ? {} : { at: Math.floor(Date.parse(o.last_modified) / 1000) }) });
      return out;
    },
    async r2Put(bucket, key, bytes, contentType) {
      const path = objectPath(bucket, key);
      const res = await call(path, { method: "PUT", body: bytes, headers: contentType === undefined ? {} : { "Content-Type": contentType } });
      if (!res.ok) throw new Error(`Cloudflare API PUT /accounts/<account>${path} answered ${res.status}`);
    },
    /** One object's bytes; null when it isn't there. */
    async r2Get(bucket, key) {
      const path = objectPath(bucket, key);
      const res = await call(path);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Cloudflare API GET /accounts/<account>${path} answered ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
    async kvTitle(id) {
      return (await get(`/storage/kv/namespaces/${enc(id)}`))?.result?.title ?? null;
    },
    async d1Name(id) {
      return (await get(`/d1/database/${enc(id)}`))?.result?.name ?? null;
    },
    /** The names of some keys of a KV namespace under a prefix: empty only when there are none. */
    async kvKeys(id, prefix) {
      return (await someOf(`/storage/kv/namespaces/${enc(id)}/keys?limit=1000&prefix=${enc(prefix)}`)).map((k) => String(k.name));
    },
    /** One key's value as text; null when it isn't there. */
    kvGet: (id, key) => kvValue(id, key),
    async kvPut(id, key, value) {
      await kvValue(id, key, { method: "PUT", body: value });
    },
    async kvDelete(id, key) {
      await kvValue(id, key, { method: "DELETE" });
    },
    /** Every key, with its expiry and metadata. */
    async kvList(id) {
      const out = [];
      for await (const page of pagesOf(`/storage/kv/namespaces/${enc(id)}/keys?limit=1000`)) out.push(...page);
      return out;
    },
    /** Up to 100 keys' values as text, null for one that isn't there. */
    async kvGetMany(id, keys) {
      const values = (await send("POST", `/storage/kv/namespaces/${enc(id)}/bulk/get`, { keys, type: "text" }))?.values ?? {};
      return new Map(keys.map((k) => [k, Object.hasOwn(values, k) ? values[k] : null]));
    },
    /** Writes { key, value, metadata?, expiration? } entries. */
    kvPutMany: (id, entries) => kvMany("PUT", `/storage/kv/namespaces/${enc(id)}/bulk`, entries),
    kvDeleteMany: (id, keys) => kvMany("POST", `/storage/kv/namespaces/${enc(id)}/bulk/delete`, keys),
    /** The same for an R2 bucket's objects. */
    async r2Keys(bucket, prefix) {
      return (await someOf(`/r2/buckets/${enc(bucket)}/objects?per_page=1000&prefix=${enc(prefix)}`)).map((o) => String(o.key));
    },
    /** When an R2 bucket was made, in Unix seconds; null when there is none. */
    async r2MadeAt(bucket) {
      const path = `/r2/buckets/${enc(bucket)}`;
      const found = await get(path);
      if (found === null) return null;
      const at = Date.parse(found.result?.creation_date);
      if (Number.isNaN(at)) throw new Error(`Cloudflare API GET /accounts/<account>${path} gave no creation_date`);
      return Math.floor(at / 1000);
    },
    /** One SELECT's rows. A token that may only read is enough: Cloudflare refuses it any write here. */
    async d1Rows(id, sql) {
      return (await d1Query(id, { sql }, 1))[0].results;
    },
    /** Several SELECTs' rows, read as one batch. */
    async d1Reads(id, list) {
      return (await d1Query(id, { batch: list.map((sql) => ({ sql, params: [] })) }, list.length)).map((r) => r.results);
    },
    /**
     * Runs [sql, params] pairs on a D1 database as one batch (D1's query
     * endpoint), each value bound. Throws unless every statement succeeded;
     * the error names the statement's place and Cloudflare's numeric error
     * codes, never its text or a value.
     */
    async d1Batch(id, statements) {
      await d1Query(id, { batch: statements.map(([sql, params]) => ({ sql, params })) }, statements.length);
    },
    /** true when the token may list notification policies; false when Cloudflare refuses it (401, 403). */
    async canReadNotificationPolicies() {
      const path = "/alerting/v3/policies";
      const res = await call(path);
      if (res.ok) return true;
      if (res.status === 401 || res.status === 403) return false;
      throw new Error(`Cloudflare API GET /accounts/<account>${path} answered ${res.status}`);
    },
    async workersSubdomain() {
      return (await get("/workers/subdomain"))?.result?.subdomain ?? null;
    },
  };
}
