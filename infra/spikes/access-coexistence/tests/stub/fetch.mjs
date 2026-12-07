// Preloaded in kit.test.sh: Cloudflare's API answers from $STUB_ROUTES and
// $STUB_TOKENS, and any other request fails, so the kit's tests never reach
// the network.
import { readFileSync } from "node:fs";

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const ok = (file) => ({ ok: true, status: 200, json: async () => ({ success: true, result: JSON.parse(readFileSync(file, "utf8")) }) });
  if ((init.method ?? "GET") === "GET" && /\/zones\/[^/]+\/workers\/routes$/.test(u)) return ok(process.env.STUB_ROUTES);
  if ((init.method ?? "GET") === "GET" && /\/accounts\/[^/]+\/access\/service_tokens\?/.test(u)) return ok(process.env.STUB_TOKENS);
  throw new Error(`stub fetch: unexpected ${init.method ?? "GET"} ${u}`);
};
