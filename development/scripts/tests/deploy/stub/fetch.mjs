// Preloaded with --import in the deploy suite: GitHub's and Cloudflare's APIs,
// and for the live hook the deployed hosts, answer from $STUB_API (a JSON list
// of {method, url (a regex), status, body, location, headers (response
// headers by lower-case name), withHeader: a request header that must be
// present, headerEquals: [name, value] a request header that must hold
// exactly that value, argv: a word the process's arguments must include (a
// route only for, say, `cli.mjs with-workers-dev`), raw: true to answer a
// string body as itself rather than as JSON (a page's HTML), base64: a body of
// bytes (an R2 object), d1Batch: true to
// answer a D1 batch with one success a statement, and a lone query with
// `rows`}), the first match wins,
// every call is appended to $STUB_API_LOG (method, URL, and whether an
// Authorization header was sent, never its value; a d1Batch call's body goes
// to $STUB_API_LOG.d1, one line a request), and any other request
// fails, so a test can never reach the network. The one wait for KV's old
// answers (KV_SETTLES_MS, backup/lib/losses.mjs) takes no time here, since no
// answer here is old; losses.test.mjs and restore.test.mjs check that it waits.
import { appendFileSync, readFileSync } from "node:fs";

const { setTimeout } = globalThis;
globalThis.setTimeout = (fn, ms, ...args) => setTimeout(fn, ms === 65_000 ? 0 : ms, ...args);

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const method = init.method ?? "GET";
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (process.env.STUB_API_LOG) appendFileSync(process.env.STUB_API_LOG, `${method} ${u} auth=${headers.authorization ? "yes" : "no"}\n`);
  const routes = process.env.STUB_API ? JSON.parse(readFileSync(process.env.STUB_API, "utf8")) : [];
  const hit = routes.find(
    (r) =>
      (r.method ?? "GET") === method &&
      new RegExp(r.url).test(u) &&
      (!r.withHeader || headers[r.withHeader.toLowerCase()] !== undefined) &&
      (!r.headerEquals || headers[r.headerEquals[0].toLowerCase()] === r.headerEquals[1]) &&
      (!r.argv || process.argv.includes(r.argv)),
  );
  if (!hit) throw new Error(`stub fetch: unexpected ${method} ${u}`);
  const status = hit.status ?? 200;
  if (hit.d1Batch) {
    const { batch } = JSON.parse(init.body);
    if (batch && process.env.STUB_API_LOG) appendFileSync(`${process.env.STUB_API_LOG}.d1`, `${JSON.stringify(batch)}\n`);
    hit.body = { success: true, result: batch ? batch.map(() => ({ success: true, results: [] })) : [{ success: true, results: hit.rows ?? [] }] };
  }
  const respHeaders = Object.fromEntries(Object.entries(hit.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (hit.location) respHeaders.location = hit.location;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (h) => respHeaders[h.toLowerCase()] ?? null },
    json: async () => hit.body,
    arrayBuffer: async () => Uint8Array.from(Buffer.from(hit.base64 ?? "", "base64")).buffer,
    text: async () => (hit.raw === true && typeof hit.body === "string" ? hit.body : JSON.stringify(hit.body ?? "")),
  };
};
