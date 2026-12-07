// Preloaded with --import in the infra suite: Cloudflare's API answers from
// $STUB_PAGE_RULES (a JSON file) or with $STUB_PAGE_RULES_STATUS, and any
// other request fails, so a test can never reach the network.
import { readFileSync } from "node:fs";

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if ((init.method ?? "GET") !== "GET" || !/\/zones\/[^/]+\/pagerules$/.test(u)) throw new Error(`stub fetch: unexpected ${init.method ?? "GET"} ${u}`);
  const status = Number(process.env.STUB_PAGE_RULES_STATUS || 200);
  const body = status === 200 ? JSON.parse(readFileSync(process.env.STUB_PAGE_RULES, "utf8")) : { success: false };
  return { ok: status === 200, status, json: async () => body };
};
