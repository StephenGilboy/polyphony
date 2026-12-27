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

describe("security: given production's bindings (Fugue, Repertoire and Tonic, D-18, D-379, FUG-0011, REP-0010)", () => {
  it("the protected resource metadata and the 401 challenge offer the Public Scopes only: Cadence's own cadence:read (never cadence:read_private, D-433), Fugue's reading and responding, Repertoire's joining and reading (never repertoire:curate), and tonic:read", async () => {
    const r = await worker.fetch(new Request("https://cadence.example.test/.well-known/oauth-protected-resource/mcp"));
    expect(r.status).toBe(200);
    expect(((await r.json()) as { scopes_supported: string[] }).scopes_supported).toEqual(["cadence:read", "fugue:read", "fugue:respond", "repertoire:join", "repertoire:read", "tonic:read"]);
    expect((await ask("")).headers.get("www-authenticate")).toMatch(/, scope="cadence:read fugue:read fugue:respond repertoire:join repertoire:read tonic:read"$/);
  });
});

describe("given production's scheduled run (CAD-0006 PR 3, D-390)", () => {
  it("probes production's Motifs, Fugue, Repertoire and Tonic (FUG-0011 PR 4, REP-0010), and stores them in the environment's one registry, with no Echo", async () => {
    const env = workerEnv as Record<string, unknown>;
    expect(Object.keys(env).filter((k) => k.startsWith("MOTIF_"))).toEqual(["MOTIF_FUGUE", "MOTIF_REPERTOIRE", "MOTIF_TONIC"]);
    const one = (env.REGISTRY as { getByName(n: string): { snapshot(): Promise<{ registry: Registry }> } }).getByName(REGISTRY_OBJECT);
    const before = (await one.snapshot()).registry.version;
    const { errors } = await logsOf(() => cadence.scheduled(createScheduledController({ cron: "* * * * *" }), env, createExecutionContext()));
    expect(errors).toEqual([]);
    const after = (await one.snapshot()).registry;
    expect(after.version).toBeGreaterThan(before);
    expect(Object.keys(after.motifs).sort()).toEqual(["fugue", "repertoire", "tonic"]);
    for (const m of ["fugue", "repertoire", "tonic"]) {
      expect(after.motifs[m], m).toMatchObject({ state: "Degraded", reason: "ProbeRecovered" });
      expect(typeof after.motifs[m]?.digest, m).toBe("string");
    }
  });
});

/** One tools/call through production's Cadence with a token production's Fermata stand-in grants. */
const call = (name: string, args: Record<string, unknown>, token = "fermata-fugue") =>
  worker.fetch(
    new Request("https://cadence.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name, arguments: args, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } },
      }),
    }),
  );

describe("given a reader's Grant with Fugue's Public Scopes in production (FUG-0011, D-389)", () => {
  it("when fugue.respond is called, then Fugue refuses it as closed (its unavailable answer, which Cadence passes on as its generic Tool error), through the real binding", async () => {
    // Cadence routes from the registry the probe fills (D-392), so this runs after the scheduled run above, as in production.
    const one = ((workerEnv as Record<string, unknown>).REGISTRY as { getByName(n: string): { snapshot(): Promise<{ manifests: Record<string, string> }> } }).getByName(REGISTRY_OBJECT);
    expect(Object.keys((await one.snapshot()).manifests)).toContain("fugue");
    const { result: r, records } = await logsOf(async () => call("fugue.respond", { slug: "any-post", text: "Hello" }));
    expect(r.status).toBe(200);
    const text = await r.text();
    // Cadence never passes a Motif's own message on (CAD-0002 security 4), so the reader sees the fixed text.
    expect(JSON.parse(text)["result"]).toMatchObject({ isError: true, content: [{ type: "text", text: "The tool failed." }] });
    expect(text).not.toContain("Hello");
    expect(records.find((x) => x["worker"] === "cadence" && x["tool"] === "fugue.respond")).toMatchObject({ motif: "fugue", outcome: "tool_error", reason: "tools-call:motif:unavailable" });
  });
});

describe("security: given the Owner's agents hand Lessons in in production (REP-0004, D-465)", () => {
  const HAND_IN = ["repertoire.propose", "repertoire.my_proposals"];

  it("Repertoire's manifest there has both Tools, and asks repertoire:propose for each and for nothing else", async () => {
    // After the scheduled run above, as Fugue's.
    const one = ((workerEnv as Record<string, unknown>).REGISTRY as { getByName(n: string): { snapshot(): Promise<{ manifests: Record<string, string> }> } }).getByName(REGISTRY_OBJECT);
    const { tools } = JSON.parse((await one.snapshot()).manifests["repertoire"] ?? "") as { tools: { name: string; required_scope: string }[] };
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(HAND_IN));
    expect(tools.filter((t) => t.required_scope === "repertoire:propose" || HAND_IN.includes(t.name)).map((t) => [t.name, t.required_scope])).toEqual(HAND_IN.map((name) => [name, "repertoire:propose"]));
  });

  it("given a reader's Grant with Repertoire's Public Scopes and not repertoire:propose, when it calls either by name, then the answer is the one for a Tool that doesn't exist", async () => {
    // A Grant for each call: a second one on the same Grant is refused as too many requests, whatever it asks for.
    const answer = async (name: string, grant: number) => {
      const r = await call(name, {}, `fermata-library-${grant}`);
      return { status: r.status, body: await r.text() };
    };
    const unknown = await answer("repertoire.nobody_lists_this", 1);
    expect(unknown.status).toBe(200);
    expect(JSON.parse(unknown.body)).toMatchObject({ error: { code: -32602, message: "Unknown tool" } });
    for (const [i, name] of HAND_IN.entries()) expect(await answer(name, i + 2), name).toEqual(unknown);
  });
});
