// OVT-0001 security scenarios, in the Workers runtime (the "staging" project).
import { describe, expect, it } from "vitest";
import { CSP } from "../src/domain/headers.ts";
import { STAGING_MCP_URL } from "./fixtures/site.ts";
import { SECURITY_HEADERS, captured, envWith, get } from "./helpers.ts";

describe("security: given a request to a path Overture doesn't own (security 1)", () => {
  it.each(["/chatter", "/connect", "/connectx", "/chat/", "/chat.md", "/%2F", "//", "/INDEX.md", "/index.html", "/connect/assets/../wrangler.jsonc", "/connect/assets/x.map", "/connect/assets/tokens.css.map", "/wrangler.jsonc", "/src/index.ts", "/public/connect/assets/tokens.css", "/llms.txt"])(
    "then %s answers 404 with no detail",
    async (path) => {
      const r = await get(path);
      expect(r.status).toBe(404);
      expect(await r.text()).toBe("Not found.\n");
      expect(r.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(r.headers.get("content-security-policy")).toBe(CSP);
    },
  );
});

describe("security: given a crafted Host or X-Forwarded-Host (security 3)", () => {
  it("then no URL on the page, or in the twin, comes from a request header", async () => {
    const plain = await (await get("/")).text();
    const crafted = await (await get("/", { base: "https://attacker.example", headers: { "x-forwarded-host": "evil.example", host: "evil.example", forwarded: "host=evil.example" } })).text();
    expect(crafted).toBe(plain);
    expect(crafted).not.toMatch(/attacker\.example|evil\.example|crafted-host/);
    const md = await (await get("/index.md", { base: "https://attacker.example", headers: { "x-forwarded-host": "evil.example" } })).text();
    expect(md).not.toMatch(/attacker\.example|evil\.example/);
    expect(md).toContain(STAGING_MCP_URL);
  });

  it("then a plain-HTTP redirect's Location is the configured origin", async () => {
    const r = await get("/?q=1", { base: "http://attacker.example", headers: { "x-forwarded-host": "evil.example" } });
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe("https://staging.example.com/?q=1");
  });
});

describe("security: given another site framing the page (security 4)", () => {
  it("then every response kind says frame-ancestors 'none'", async () => {
    for (const r of [await get("/"), await get("/index.md"), await get("/connect/assets/tokens.css"), await get("/nope"), await get("/", { method: "DELETE" })]) {
      expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    }
  });
});

describe("security: given any page outside /chat (security 6)", () => {
  it("then no response sets a cookie", async () => {
    const cookie = { headers: { cookie: "a=b" } };
    for (const r of [await get("/", cookie), await get("/index.md", cookie), await get("/connect/assets/accent.js", cookie), await get("/nope", cookie), await get("/", { method: "OPTIONS" }), await get("/", { base: "http://x.example" })]) {
      expect(r.headers.get("set-cookie")).toBeNull();
    }
  });
});

describe("security: given site config that is missing or invalid", () => {
  it.each([
    ["MCP_URL", { MCP_URL: undefined }],
    ["MCP_URL", { MCP_URL: "{{mcp-url}}" }],
    ["SITE_NAME", { SITE_NAME: undefined }],
    ["SITE_LINKS", { SITE_LINKS: "[{\"label\":\"<b>secret-value</b>\"}]" }],
    ["HSTS", { HSTS: "secret-value" }],
  ] as const)("then every path answers 503 with the security headers but no HSTS, and the log names %s, never its value", async (key, over) => {
    const env = envWith(over);
    const { result, lines } = await captured(async () => Promise.all(["/", "/index.md", "/privacy", "/nope"].map((p) => get(p, { env }))));
    for (const r of result) {
      expect(r.status).toBe(503);
      expect(await r.text()).toBe("This site is not configured yet.\n");
      for (const h of SECURITY_HEADERS) expect(r.headers.get(h), h).not.toBeNull();
      expect(r.headers.get("strict-transport-security")).toBeNull();
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
    expect(lines.some((l) => l.includes(key))).toBe(true);
    expect(lines.join("\n")).not.toMatch(/secret-value|mcp-url/);
  });

  // FU-740: Fermata's pages load the page shell from here (D-261), so the
  // assets don't wait for the site config.
  it("then the page shell's assets are still served, with the security headers but no HSTS", async () => {
    const env = envWith({ SITE_NAME: undefined });
    for (const p of ["/connect/assets/tokens.css", "/connect/assets/accent.js"]) {
      const r = await get(p, { env });
      expect(r.status, p).toBe(200);
      expect((await r.text()).length, p).toBeGreaterThan(0);
      for (const h of SECURITY_HEADERS) expect(r.headers.get(h), `${p} ${h}`).not.toBeNull();
      expect(r.headers.get("strict-transport-security"), p).toBeNull();
    }
    // Only the named assets: anything else still waits for the config.
    const missing = await get("/connect/assets/nope.css", { env });
    expect(missing.status).toBe(503);
    const http = await get("/connect/assets/tokens.css", { env, base: "http://x.example" });
    expect(http.status).toBe(503);
  });

  it("then the config line goes through console.error, so Workers Issues groups it", async () => {
    const { errors } = await captured(async () => get("/", { env: envWith({ SITE_NAME: undefined }) }));
    expect(errors).toHaveLength(1);
    expect(JSON.parse(errors[0] ?? "")).toMatchObject({ worker: "overture", outcome: "unconfigured", reason: "config:SITE_NAME" });
  });
});

describe("security: given an exception while answering (OPS-0004)", () => {
  it("then the answer is a fixed 500 with the security headers, and one console.error line with only the error's class", async () => {
    const env = envWith();
    Object.defineProperty(env, "SITE_NAME", {
      get() {
        throw new TypeError("visitor@example.test secret-value");
      },
    });
    const { result: r, lines, errors } = await captured(async () => get("/", { env }));
    expect(r.status).toBe(500);
    expect(await r.text()).toBe("Something went wrong.\n");
    for (const h of SECURITY_HEADERS) expect(r.headers.get(h), h).not.toBeNull();
    expect(lines).toHaveLength(1);
    expect(errors).toHaveLength(1);
    expect(JSON.parse(errors[0] ?? "")).toMatchObject({ worker: "overture", outcome: "error", error: "TypeError" });
    expect(lines.join("\n")).not.toMatch(/visitor|example\.test|secret-value/);
  });
});
