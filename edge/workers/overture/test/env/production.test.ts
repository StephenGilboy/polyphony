// Run by the "production" project: Overture as env.production configures it,
// with production's sample site config bound as the deploy would fill it.
import { describe, expect, it } from "vitest";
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
