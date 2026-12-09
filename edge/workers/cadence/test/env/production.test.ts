// Run by the "production" project: Cadence as env.production configures it.
// It has no TokenAuthority until FER-0004 (D-18), so every request it would
// serve answers 503; the deploy never sends it to production before CAD-0005
// (development/scripts/deploy/staging-only.json, tested in the deploy suite).
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const worker = (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default;

describe("security: given Cadence in production", () => {
  it("refuses every MCP request with 503, whatever token it carries", async () => {
    for (const auth of ["Bearer polyphony-testkit-synthetic-claims.reader", "Bearer anything", ""]) {
      const r = await worker.fetch(
        new Request("https://example.org/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: auth },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
      );
      expect(r.status).toBe(503);
      expect(await r.text()).not.toContain("echo");
    }
  });
});
