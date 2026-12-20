// Run by the "production" project: Cadence as env.production configures it.
// Its TokenAuthority is production's Fermata over the FERMATA binding
// (CAD-0003 PR 2, D-291; here the pool's stand-in), so a token Fermata
// refuses, or none, is the one 401, and the testkit's tokens mean nothing.
// CAD-0005 releases Cadence to production: it left
// development/scripts/deploy/staging-only.json (tested in the deploy suite).
import type { Registry } from "@polyphony/counterpoint";
import { createExecutionContext, createScheduledController } from "cloudflare:test";
import { env as workerEnv, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import cadence from "../../src/index.ts";
import { REGISTRY_OBJECT } from "../../src/shell/registry/durable_object.ts";
import { logsOf } from "../helpers.ts";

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

describe("security: given production's bindings (Tonic alone, D-18, D-379)", () => {
  it("the protected resource metadata and the 401 challenge offer tonic:read only", async () => {
    const r = await worker.fetch(new Request("https://cadence.example.test/.well-known/oauth-protected-resource/mcp"));
    expect(r.status).toBe(200);
    expect(((await r.json()) as { scopes_supported: string[] }).scopes_supported).toEqual(["tonic:read"]);
    expect((await ask("")).headers.get("www-authenticate")).toMatch(/, scope="tonic:read"$/);
  });
});

describe("given production's scheduled run (CAD-0006 PR 3, D-390)", () => {
  it("probes production's one Motif, Tonic, and stores it in the environment's one registry, with no Echo", async () => {
    const env = workerEnv as Record<string, unknown>;
    expect(Object.keys(env).filter((k) => k.startsWith("MOTIF_"))).toEqual(["MOTIF_TONIC"]);
    const one = (env.REGISTRY as { getByName(n: string): { snapshot(): Promise<{ registry: Registry }> } }).getByName(REGISTRY_OBJECT);
    const before = (await one.snapshot()).registry.version;
    const { errors } = await logsOf(() => cadence.scheduled(createScheduledController({ cron: "* * * * *" }), env, createExecutionContext()));
    expect(errors).toEqual([]);
    const after = (await one.snapshot()).registry;
    expect(after.version).toBeGreaterThan(before);
    expect(Object.keys(after.motifs)).toEqual(["tonic"]);
    expect(after.motifs.tonic).toMatchObject({ state: "Degraded", reason: "ProbeRecovered" });
    expect(typeof after.motifs.tonic?.digest).toBe("string");
  });
});
