// Run by the "local" project: Overture as wrangler.jsonc's top level
// configures it, with the neutral sample site config written there (D-104).
import { env as workerEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { LOCAL_MCP_URL } from "../fixtures/site.ts";
import { get } from "../helpers.ts";

describe("given local's sample site config", () => {
  it("then the Home page shows the sample's MCP URL and names, and HSTS is on by default", async () => {
    const r = await get("/");
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain(LOCAL_MCP_URL);
    expect(html).toContain("Example Site");
    expect(await (await get("/chat")).text()).toContain("Example Owner");
    expect(r.headers.get("strict-transport-security")).toBe("max-age=31536000");
  });

  it("then a plain-HTTP request redirects to the sample's origin", async () => {
    const r = await get("/", { base: "http://localhost:8787" });
    expect(r.headers.get("location")).toBe("https://example.com/");
  });
});

// OVT-0007 PR 3: local's level wires the chat as staging's and production's
// do, except Workers AI, which local never binds (D-387, D-13).
describe("given local's wrangler level", () => {
  it("then it binds ChatGuard, both chat limits and Cadence's PublicChat, and no Workers AI", () => {
    const env = workerEnv as Record<string, unknown>;
    expect(typeof (env["CHAT_GUARD"] as { getByName?: unknown }).getByName).toBe("function");
    for (const b of ["CHAT_IP_LIMIT", "CHAT_SESSION_LIMIT"]) expect(typeof (env[b] as { limit?: unknown }).limit, b).toBe("function");
    expect(env["PUBLIC_CHAT"], "PUBLIC_CHAT").toBeDefined();
    expect(env["AI"], "AI").toBeUndefined();
  });
});
