// Run by the "local" project: Overture as wrangler.jsonc's top level
// configures it, with the neutral sample site config written there (D-104).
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
    expect(html).toContain("Example Owner");
    expect(r.headers.get("strict-transport-security")).toBe("max-age=31536000");
  });

  it("then a plain-HTTP request redirects to the sample's origin", async () => {
    const r = await get("/", { base: "http://localhost:8787" });
    expect(r.headers.get("location")).toBe("https://example.com/");
  });
});
