// Run by the "production" project: Overture as env.production configures it,
// with production's sample site config bound as the deploy would fill it.
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { parseChatConfig } from "../../src/domain/chat/config.ts";
import { CHAT_TURNSTILE_ACTION } from "../../src/domain/chat/turnstile.ts";
import { siteverifyWith } from "../../src/shell/chat/siteverify.ts";
import { handle } from "../../src/shell/handler.ts";
import { REAL_SHAPED_SECRET, REAL_SHAPED_SITEKEY, TEST_SECRET, TEST_SITEKEY, chatVar } from "../fixtures/chat.ts";
import { LOCAL_MCP_URL, PRODUCTION_MCP_URL, STAGING_MCP_URL } from "../fixtures/site.ts";
import { SAMPLE_HOME } from "../fixtures/fugue-page.ts";
import { OWNED_PATHS, namedIn, unroutedRows } from "../fixtures/owned.ts";
import { envWith, get } from "../helpers.ts";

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

/** Cadence with a published Page to read, and a draft link that was real: a path's 404 on production must come from production's config, not from there being nothing to show. */
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const withAPage = {
  PUBLIC_CHAT: {
    readDraft: () => bytes({ lockdown: "off", draft: "changed" }),
    readSource: () => bytes({ lockdown: "off", state: "Online", key: "k", read: { type: "answered", items: 1 }, code: "ok", value: SAMPLE_HOME }),
    readPage: (blocksText: string) => {
      let [own, section] = [0, 0];
      const items = (JSON.parse(blocksText) as { blocks: { type: string }[] }).blocks.map((x) => (x.type === "own" ? { type: "own", own: own++ } : { ...x, section: ++section }));
      return bytes({ lockdown: "off", plan: { type: "page", items }, motifs: {}, panels: [] });
    },
  },
};
/** Every switch that opens a page, on. A page behind a new switch needs it here, or the control below fails. */
const SWITCHES = { PAGES: "on" };
/** The switches production's config names, each on whatever its sample value is: the deploy fills the real one, so an empty sample must not hide a page. */
const DECLARED = Object.fromEntries(Object.entries(SWITCHES).filter(([k]) => Object.hasOwn(workerEnv, k)));

// FU-921 (D-425): the catch-all route brings every path to Overture, so its
// own routing, not the route table, keeps a staging-only page off production.
// FU-945: the paths come from the route table and from Overture's own list.
describe("security: given a path only staging routes, or none does", () => {
  const ownedUnrouted = OWNED_PATHS.filter((p) => !namedIn("production", p));
  const unserved = [...new Set([...unroutedRows("production"), ...ownedUnrouted, "/x", "/wp-login.php", "/MCP", "/.well-known/oauth-protected-resource"])];

  it("then production answers Overture's 404, with or without a query string, and reads nothing", async () => {
    for (const path of unserved.flatMap((p) => [p, `${p}?fbclid=1`])) {
      const r = await get(path, { env: envWith({ ...withAPage, ...DECLARED }) });
      expect(r.status, `${path}: production serves it, and no named production row routes it`).toBe(404);
      expect(await r.text(), path).toBe("Not found.\n");
      expect(r.headers.get("x-content-type-options"), path).toBe("nosniff");
    }
  });

  it("then every path Overture owns does answer once its switch is on, so a 404 above is production's config at work", async () => {
    for (const path of OWNED_PATHS) expect((await get(path, { env: envWith({ ...withAPage, ...SWITCHES }) })).status, path).not.toBe(404);
  });

  it("then these tests have a sample for every value the deploy fills in production, none left as its placeholder", () => {
    const unfilled = Object.entries(workerEnv as Record<string, unknown>).filter(([, v]) => typeof v === "string" && v.includes("{{"));
    expect(unfilled.map(([k]) => k)).toEqual([]);
  });

  // FUG-0019 PR 4: open here as on staging, with no switch.
  it("then a draft link that isn't one gets the draft page's own 404, kept by nobody", async () => {
    const r = await get(`/draft/${"A".repeat(43)}`, { env: envWith({ PUBLIC_CHAT: { readDraft: () => bytes({ lockdown: "off", draft: "not_found" }) } }) });
    expect([r.status, r.headers.get("cache-control"), r.headers.get("x-robots-tag")]).toEqual([404, "no-store, no-transform", "noindex, nofollow"]);
    expect(await r.text()).toContain("This link doesn&#39;t work");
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

  // FU-893: staging's test pair never answers with an action, so only this level's strict check sees one.
  // Each caller its own address: the unfilled limit marker lets one through.
  const start = (ip: string, answer: Record<string, unknown>) => {
    const sent: URLSearchParams[] = [];
    const verify = siteverifyWith(async (r) => {
      sent.push(new URLSearchParams(await r.text()));
      return Response.json(answer);
    });
    const request = new Request(`${origin}/chat/session`, { method: "POST", headers: { origin, "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify({ turnstile: crypto.randomUUID() }) });
    return handle(request, env as never, { verify, now: () => 1_900_000_000 }).then((response) => ({ response, sent }));
  };
  const passed = { success: true, "error-codes": [], challenge_ts: "2026-12-23T00:00:00.000Z", hostname: new URL(origin).hostname, cdata: "", metadata: { interactive: false } };

  it("then a visitor who passes the chat's own widget gets a session, checked with production's own secret (FU-893)", async () => {
    const { response, sent } = await start("192.0.2.30", { ...passed, action: CHAT_TURNSTILE_ACTION });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(/^__Host-overture-chat=v1\./);
    expect(sent.map((b) => b.get("secret"))).toEqual([REAL_SHAPED_SECRET]);
  });

  it.each([["no action", "", "192.0.2.31"], ["another widget's action", "sign-in", "192.0.2.32"]])("security: then a passed check with %s gets no session", async (_label, action, ip) => {
    const { response } = await start(ip, { ...passed, action });
    expect(response.status).toBe(403);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
