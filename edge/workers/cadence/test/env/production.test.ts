// Run by the "production" project: Cadence as env.production configures it.
// Its TokenAuthority is production's Fermata over the FERMATA binding
// (CAD-0003 PR 2, D-291; here the pool's stand-in), so a token Fermata
// refuses, or none, is the one 401, and the testkit's tokens mean nothing.
// The deploy still never sends Cadence to production before CAD-0005
// (development/scripts/deploy/staging-only.json, tested in the deploy suite).
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const worker = (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default;

const ask = (auth: string) =>
  worker.fetch(
    new Request("https://cadence.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", ...(auth === "" ? {} : { authorization: auth }) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
  );

describe("security: given Cadence in production", () => {
  it("refuses a testkit token, a made-up one, a refused one and none with 401, and lists no Tools", async () => {
    for (const auth of ["Bearer polyphony-testkit-synthetic-claims.reader", "Bearer anything", "Bearer fermata-refused", ""]) {
      const r = await ask(auth);
      expect(r.status, auth).toBe(401);
      expect(await r.text()).not.toContain("echo");
    }
  });

  it("answers 503 when Fermata can't answer, never 401 or a pass", async () => {
    const r = await ask("Bearer fermata-throws");
    expect(r.status).toBe(503);
  });
});
