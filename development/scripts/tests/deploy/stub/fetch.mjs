// Preloaded with --import in the deploy suite: GitHub's and Cloudflare's APIs
// answer from $STUB_API (a JSON list of {method, url (a regex), status, body,
// location, withHeader: a request header that must be present for a match}),
// the first match wins, every call is appended to $STUB_API_LOG (method, URL,
// and whether an Authorization header was sent, never its value), and any
// other request fails, so a test can never reach the network.
import { appendFileSync, readFileSync } from "node:fs";

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const method = init.method ?? "GET";
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (process.env.STUB_API_LOG) appendFileSync(process.env.STUB_API_LOG, `${method} ${u} auth=${headers.authorization ? "yes" : "no"}\n`);
  const routes = process.env.STUB_API ? JSON.parse(readFileSync(process.env.STUB_API, "utf8")) : [];
  const hit = routes.find((r) => (r.method ?? "GET") === method && new RegExp(r.url).test(u) && (!r.withHeader || headers[r.withHeader.toLowerCase()] !== undefined));
  if (!hit) throw new Error(`stub fetch: unexpected ${method} ${u}`);
  const status = hit.status ?? 200;
  const loc = hit.location ?? null;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (h) => (h.toLowerCase() === "location" ? loc : null) },
    json: async () => hit.body,
    text: async () => JSON.stringify(hit.body ?? ""),
  };
};
