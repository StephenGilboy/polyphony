// CAD-0002 acceptance, end to end in the staging project: real MCP clients
// of both protocol eras, Cadence with the testkit's TokenAuthority and
// Access team, and the real Echo over a real service binding (D-27).
import { describe, expect, it } from "vitest";
import { connect, freshEnv, harness, logsOf, modernCall, post } from "./helpers.ts";

describe("tools/list", () => {
  it.each(["2026-07-28", "2025-11-25"] as const)("lists echo.say to a %s client whose token holds echo:read", async (era) => {
    const h = await harness();
    const client = await connect(h, era, "reader");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["echo.hello", "echo.say"]);
    const say = tools.find((t) => t.name === "echo.say");
    expect(say?.inputSchema).toMatchObject({ type: "object", required: ["text"] });
    await client.close();
  });

  it("marks the 2026-07-28 list cacheScope private, since it depends on the token", async () => {
    const h = await harness();
    const r = await post(
      h,
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } },
      { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" },
    );
    expect(r.status).toBe(200);
    const body = (await r.json()) as { result: { cacheScope: string; ttlMs: number; tools: unknown[] } };
    expect(body.result.cacheScope).toBe("private");
    expect(body.result.ttlMs).toBeGreaterThanOrEqual(0);
  });

  it("lists no Tools when the token's Scopes are empty", async () => {
    const h = await harness();
    for (const era of ["2026-07-28", "2025-11-25"] as const) {
      const client = await connect(h, era, "none");
      expect((await client.listTools()).tools).toEqual([]);
      await client.close();
    }
  });
});

describe("tools/call", () => {
  it.each(["2026-07-28", "2025-11-25"] as const)("echo.say answers a %s client with the echoed text, Echo having verified Cadence's claims", async (era) => {
    const h = await harness();
    const client = await connect(h, era, "reader");
    expect(await client.callTool({ name: "echo.say", arguments: { text: "hello there" } })).toMatchObject({ content: [{ type: "text", text: "hello there" }] });
    expect(await client.callTool({ name: "echo.say", arguments: { text: "Marco" } })).toMatchObject({ content: [{ type: "text", text: "Polo" }] });
    await client.close();
  });

  it("returns 403 insufficient_scope naming the Scope for a Public Scope the token lacks", async () => {
    const h = await harness();
    const call = modernCall("echo.say", { text: "x" });
    const r = await post(h, call.body, { ...call.headers, authorization: "Bearer polyphony-testkit-synthetic-claims.other" });
    expect(r.status).toBe(403);
    expect(r.headers.get("www-authenticate")).toBe('Bearer error="insufficient_scope", scope="echo:read", resource_metadata="https://cadence.example.test/.well-known/oauth-protected-resource/mcp"');
  });

  it("answers a Tool whose Scope is not Public, and not held, exactly as an unknown Tool", async () => {
    const env = freshEnv({ MOTIF_HANGING: "TEST_HANGING" });
    const h = await harness(env);
    const unknown = await post(h, modernCall("nobody.lists_this").body, modernCall("nobody.lists_this").headers);
    const priv = await post(h, modernCall("hanging.wait").body, modernCall("hanging.wait").headers);
    expect(priv.status).toBe(unknown.status);
    expect(await priv.json()).toEqual(await unknown.json());
  });

  it("returns an MCP error for an unknown Tool without contacting any Motif", async () => {
    const h = await harness();
    const { result, records } = await logsOf(() => post(h, modernCall("echo.nope").body, modernCall("echo.nope").headers));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Unknown tool" } });
    const line = records.find((r) => r.request_id !== undefined);
    expect(line).toMatchObject({ outcome: "refused", reason: "unknown_tool", motif: null });
  });
});

describe("Motifs Cadence won't bind", () => {
  it("leaves a Motif with an incompatible Contract out of tools/list and logs it once", async () => {
    const env = freshEnv({ MOTIF_STALE: "TEST_STALE" });
    const h = await harness(env);
    const { records } = await logsOf(async () => {
      for (let i = 0; i < 3; i++) {
        const client = await connect(h, "2026-07-28", "all");
        expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["echo.hello", "echo.say"]);
        await client.close();
      }
    });
    const refused = records.filter((r) => r.event === "motif_refused");
    expect(refused).toEqual([{ event: "motif_refused", binding: "MOTIF_STALE", reason: "IncompatibleContract" }]);
  });

  it("asks again for a manifest it couldn't fetch, rather than leaving the Motif out for good", async () => {
    const env = freshEnv({ MOTIF_FLAKY: "TEST_FAILING_MANIFEST" });
    const h = await harness(env);
    const first = await connect(h, "2026-07-28", "all");
    expect((await first.listTools()).tools.map((t) => t.name)).not.toContain("flaky.ping");
    await first.close();
    const realNow = Date.now;
    Date.now = () => realNow() + 31_000;
    try {
      const later = await connect(h, "2026-07-28", "all");
      expect((await later.listTools()).tools.map((t) => t.name)).toContain("flaky.ping");
      await later.close();
    } finally {
      Date.now = realNow;
    }
  });
});

describe("the TokenAuthority seam", () => {
  it("is the only source of the Subject, Grant and Scopes, and gets the verified Access identity", async () => {
    const h = await harness();
    const client = await connect(h, "2026-07-28", "reader", { "x-polyphony-scopes": "tonic:write", "x-subject": "someone" });
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["echo.hello", "echo.say"]);
    await client.close();
    expect(h.authority.calls.length).toBeGreaterThan(0);
    for (const c of h.authority.calls) expect(c.access).toEqual({ kind: "ServiceToken", client_id: "testkit-synthetic-client.access" });
  });
});
