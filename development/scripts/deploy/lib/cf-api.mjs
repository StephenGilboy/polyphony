// The few Cloudflare API reads the deploy needs (INFRA-0004): a Worker's live
// tag, bound resources' real names (FU-105), the workers.dev subdomain and a
// Worker's live version ids (its preview URL, OPS-0003), and whether the job's
// token can read notification policies (OPS-0004's pre-flight). For the daily
// check of the backups (OPS-0005): when a Worker was first made, and what an R2
// bucket holds. And its one
// write: a batch of bound statements on a D1 database (staging's seed, REP-0007).
// Errors carry the status and a path with the account id redacted, never the
// token or the id.
import { liveSourceFrom, liveTagFrom } from "./workers.mjs";

const BASE = "https://api.cloudflare.com/client/v4";

export function cfApi({ token, accountId, fetchImpl = globalThis.fetch }) {
  if (!token || !accountId) throw new Error("the Cloudflare API needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID");
  const enc = encodeURIComponent;
  const call = (path) => fetchImpl(`${BASE}/accounts/${enc(accountId)}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  async function get(path) {
    const res = await call(path);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Cloudflare API GET /accounts/<account>${path} answered ${res.status}`);
    return res.json();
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
    /** Every object under a prefix, by key, with its size. */
    async r2List(bucket, prefix) {
      const sizes = new Map();
      let cursor = "";
      do {
        const path = `/r2/buckets/${enc(bucket)}/objects?per_page=1000&prefix=${enc(prefix)}`;
        const page = await get(`${path}${cursor === "" ? "" : `&cursor=${enc(cursor)}`}`);
        if (!Array.isArray(page?.result)) throw new Error(`Cloudflare API GET /accounts/<account>${path} gave no list`);
        for (const o of page.result) sizes.set(o.key, Number(o.size));
        const next = page.result.length === 0 ? "" : (page.result_info?.cursor ?? "");
        if (next !== "" && next === cursor) throw new Error(`Cloudflare API GET /accounts/<account>${path} gave the same page twice`);
        cursor = next;
      } while (cursor !== "");
      return sizes;
    },
    /** One object's bytes; null when it isn't there. */
    async r2Get(bucket, key) {
      const path = `/r2/buckets/${enc(bucket)}/objects/${key.split("/").map(enc).join("/")}`;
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
    /**
     * Runs [sql, params] pairs on a D1 database as one batch (D1's query
     * endpoint), each value bound. Throws unless every statement succeeded;
     * the error names the statement's place and Cloudflare's numeric error
     * codes, never its text or a value.
     */
    async d1Batch(id, statements) {
      const path = `/d1/database/${enc(id)}/query`;
      const res = await fetchImpl(`${BASE}/accounts/${enc(accountId)}${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ batch: statements.map(([sql, params]) => ({ sql, params })) }),
      });
      const body = await res.json().catch(() => null);
      const codes = (Array.isArray(body?.errors) ? body.errors : []).map((e) => e?.code).filter(Number.isInteger);
      const said = codes.length > 0 ? ` (Cloudflare error ${codes.join(", ")})` : "";
      if (!res.ok) throw new Error(`Cloudflare API POST /accounts/<account>${path} answered ${res.status}${said}`);
      const results = Array.isArray(body?.result) ? body.result : [];
      const failed = results.findIndex((r) => r?.success !== true);
      if (body?.success !== true || results.length !== statements.length || failed >= 0) {
        throw new Error(`Cloudflare API POST /accounts/<account>${path} did not run every statement${failed >= 0 ? ` (statement ${failed + 1} of ${statements.length})` : ""}${said}`);
      }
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
