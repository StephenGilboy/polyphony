// Run by the "production" project: Overture as env.production configures it,
// with production's sample site config bound as the deploy would fill it.
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { parseChatConfig } from "../../src/domain/chat/config.ts";
import { REAL_SHAPED_SITEKEY, TEST_SECRET, TEST_SITEKEY, chatVar } from "../fixtures/chat.ts";
import { LOCAL_MCP_URL, PRODUCTION_MCP_URL, STAGING_MCP_URL } from "../fixtures/site.ts";
import { get } from "../helpers.ts";

describe("given production's site config", () => {
  it("then the page and its twin show production's MCP URL, not staging's or local's", async () => {
    for (const path of ["/", "/index.md"]) {
      const body = await (await get(path)).text();
      expect(body).toContain(PRODUCTION_MCP_URL);
      expect(body).not.toContain(STAGING_MCP_URL);
      expect(body).not.toContain(LOCAL_MCP_URL);
    }
  });
});

// FU-921 (D-425): the catch-all route brings every path to Overture, so its
// own routing, not the route table, keeps a staging-only page off production.
describe("security: given a path only staging routes, or none does", () => {
  // The route table's staging-only rows, then paths nothing routes by name. The live route checks take theirs from the table itself.
  const unserved = ["/connect", "/llms.txt", "/.well-known/ai-catalog.json", "/_mail-capture", "/x", "/wp-login.php", "/MCP", "/.well-known/oauth-protected-resource"];

  it("then production answers Overture's 404, with or without a query string, and reads nothing", async () => {
    for (const path of unserved.flatMap((p) => [p, `${p}?fbclid=1`])) {
      const r = await get(path);
      expect(r.status, path).toBe(404);
      expect(await r.text(), path).toBe("Not found.\n");
      expect(r.headers.get("x-content-type-options"), path).toBe("nosniff");
    }
  });

  it("then the pages it does serve answer the same with a query string as without", async () => {
    for (const path of ["/", "/index.md", "/privacy", "/privacy.md", "/terms", "/terms.md", "/robots.txt", "/chat"]) {
      const [plain, tracked] = [await get(path), await get(`${path}?fbclid=1&utm_source=x`)];
      expect(tracked.status, path).toBe(200);
      expect(await tracked.text(), path).toBe(await plain.text());
    }
  });
});

// OVT-0007 PR 3: production declares the chat's wiring from the day staging
// does (every level the same bindings), inert until the release routes /chat.
describe("given production's wrangler level", () => {
  const env = workerEnv as Record<string, unknown>;
  const origin = new URL(PRODUCTION_MCP_URL).origin;

  it("then it binds ChatGuard, both chat limits, Cadence's PublicChat and Workers AI", () => {
    expect(typeof (env["CHAT_GUARD"] as { getByName?: unknown }).getByName).toBe("function");
    for (const b of ["CHAT_IP_LIMIT", "CHAT_SESSION_LIMIT"]) expect(typeof (env[b] as { limit?: unknown }).limit, b).toBe("function");
    expect(env["PUBLIC_CHAT"], "PUBLIC_CHAT").toBeDefined();
    expect(env["AI"], "AI").toBeDefined();
  });

  it("then a real-shaped widget pair parses as a strict chat on production's host", () => {
    const r = parseChatConfig(env, origin);
    expect(r.ok ? r.chat.sitekey : r.keys).toBe(REAL_SHAPED_SITEKEY);
    expect(r.ok && r.chat.check).toEqual({ kind: "strict", hostname: new URL(origin).hostname });
  });

  it("then Cloudflare's test sitekey or secret makes production's chat unavailable (D-267)", () => {
    for (const over of [{ CHAT: chatVar(TEST_SITEKEY) }, { CHAT_TURNSTILE_SECRET: TEST_SECRET }]) {
      const r = parseChatConfig({ ...env, ...over }, origin);
      expect(r.ok, JSON.stringify(Object.keys(over))).toBe(false);
    }
  });
});
