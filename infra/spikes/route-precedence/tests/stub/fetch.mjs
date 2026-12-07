// Test stub (INFRA-0001): replaces fetch for lib/cf.mjs so the guard can be
// tested with no network. Loaded only by tests, via NODE_OPTIONS=--import.
// STUB_API is a JSON file: { "<path prefix after /client/v4>": <result> }.
// Every request is appended to STUB_LOG as "METHOD /path".
import { appendFileSync, readFileSync } from "node:fs";

const table = JSON.parse(readFileSync(process.env.STUB_API, "utf8"));
globalThis.fetch = async (url, init = {}) => {
  const method = init.method ?? "GET";
  const path = new URL(url).pathname.replace(/^\/client\/v4/, "") + new URL(url).search;
  appendFileSync(process.env.STUB_LOG, `${method} ${path}\n`);
  const key = Object.keys(table).find((prefix) => path.startsWith(prefix));
  const body = key === undefined ? { success: false, errors: [{ code: 0, message: "no stub" }] } : { success: true, result: table[key] };
  return new Response(JSON.stringify(body), { status: key === undefined ? 404 : 200, headers: { "content-type": "application/json" } });
};
