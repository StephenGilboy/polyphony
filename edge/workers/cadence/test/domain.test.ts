// CAD-0002: Cadence's pure domain (D-30): request classification, the
// refusal mapping, the listing, a Motif's answer and the configuration.
import { TEST_KEY } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import { parseConfig, parseKeySet, parseSigningKey } from "../src/domain/config.ts";
import { UNKNOWN_TOOL, callRefusal } from "../src/domain/errors.ts";

const META = "https://h.example/.well-known/oauth-protected-resource/mcp";
import { MAX_REQUEST_BYTES } from "../src/domain/limits.ts";
import { TOOLS_LIST_CACHE, mcpTools } from "../src/domain/listing.ts";
import { classifyRequest } from "../src/domain/request.ts";
import { mapMotifAnswer } from "../src/domain/result.ts";
import { headersDisagree, parseRpc } from "../src/domain/rpc.ts";

const facts = (over: Partial<Parameters<typeof classifyRequest>[0]> = {}) => ({
  method: "POST",
  url: "https://h.example/mcp",
  origin: null,
  contentType: "application/json",
  contentLength: "10",
  ...over,
});
const https = { requireHttps: true };

describe("classifyRequest", () => {
  it.each([
    [{ url: "https://h.example/mcpx" }, 404],
    [{ url: "https://h.example/mcp%2Fx" }, 404],
    [{ url: "https://h.example/MCP" }, 404],
    [{ url: "https://h.example/mcp/" }, 404],
    [{ url: "http://h.example/mcp" }, 400],
    [{ method: "GET" }, 405],
    [{ method: "DELETE" }, 405],
    [{ method: "OPTIONS" }, 405],
    [{ url: "https://h.example/mcp?access_token=x" }, 400],
    [{ url: "https://h.example/mcp?ACCESS_TOKEN=x" }, 400],
    [{ origin: "https://other.example" }, 403],
    [{ contentType: "text/plain" }, 415],
    [{ contentType: null }, 415],
    [{ contentLength: String(MAX_REQUEST_BYTES + 1) }, 413],
    [{ contentLength: "-1" }, 400],
  ] as const)("refuses %j with %i", (over, status) => {
    const r = classifyRequest(facts(over), https);
    expect(r.ok ? 200 : r.status).toBe(status);
  });

  it("takes a POST to exactly /mcp with JSON, this host's Origin or none, and a length within the bound", () => {
    expect(classifyRequest(facts(), https)).toEqual({ ok: true, route: "mcp" });
    expect(classifyRequest(facts({ origin: "https://h.example", contentType: "application/json; charset=utf-8", contentLength: null }), https)).toEqual({ ok: true, route: "mcp" });
    expect(classifyRequest(facts({ url: "http://localhost:8787/mcp" }), { requireHttps: false })).toEqual({ ok: true, route: "mcp" });
  });
});

describe("callRefusal (D-196)", () => {
  it("gives 403 insufficient_scope naming a Public Scope the token lacks", () => {
    const a = callRefusal({ type: "ScopeNotGranted", detail: "echo:read" }, META);
    expect(a.status).toBe(403);
    expect(a.headers["www-authenticate"]).toBe(`Bearer error="insufficient_scope", scope="echo:read", resource_metadata="${META}"`);
  });

  it("gives one unknown-Tool answer for UnknownTool and a name that can't be a Tool", () => {
    expect(callRefusal({ type: "UnknownTool", detail: "x.y" }, META)).toBe(UNKNOWN_TOOL);
    expect(callRefusal({ type: "InvalidName", detail: { kind: "ToolName", value: "bad name" } }, META)).toBe(UNKNOWN_TOOL);
    expect(JSON.stringify(UNKNOWN_TOOL)).not.toContain("x.y");
  });
});

describe("mcpTools", () => {
  it("sorts Counterpoint's visible Tools by name and keeps name, description and input schema", () => {
    const spec = (name: string) => ({ name, description: "d", input_schema: { type: "object" }, required_scope: "echo:read" });
    expect(mcpTools([spec("echo.say"), spec("echo.hello")] as never).map((t) => t.name)).toEqual(["echo.hello", "echo.say"]);
    expect(TOOLS_LIST_CACHE.cacheScope).toBe("private");
  });
});

describe("mapMotifAnswer (security 4)", () => {
  it("passes text content through and turns everything else into a fixed error", () => {
    expect(mapMotifAnswer(JSON.stringify({ kind: "ok", content: [{ type: "text", text: "hi" }] }))).toMatchObject({ result: { content: [{ type: "text", text: "hi" }] }, outcome: "ok" });
    const err = mapMotifAnswer(JSON.stringify({ kind: "err", code: "internal", message: "stack trace at db.ts:12" }));
    expect(JSON.stringify(err.result)).not.toContain("db.ts");
    expect(err.result.isError).toBe(true);
    expect(mapMotifAnswer(JSON.stringify({ kind: "err", code: "invalid_arguments", message: "x" })).result.content[0]?.text).toBe("Invalid arguments.");
    for (const bad of ["", "nope", JSON.stringify({ kind: "ok", content: [{ type: "image", data: "x" }] }), 7]) {
      expect(mapMotifAnswer(bad).outcome).toBe("bad_answer");
    }
  });
});

describe("parseRpc and headersDisagree", () => {
  it("reads one JSON-RPC message and the body's Tool name; refuses batches", () => {
    const r = parseRpc(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "echo.say" } }));
    expect(r.ok && r.message.toolName).toBe("echo.say");
    expect(parseRpc("[]")).toEqual({ ok: false, reason: "batch" });
    expect(parseRpc("{")).toEqual({ ok: false, reason: "parse_error" });
    expect(parseRpc(JSON.stringify({ id: {}, method: "x" }))).toEqual({ ok: false, reason: "not_a_request" });
  });

  it("flags Mcp-Method or Mcp-Name headers that disagree with the body, and only those", () => {
    const r = parseRpc(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "echo.say" } }));
    if (!r.ok) throw new Error("parse");
    expect(headersDisagree(r.message, null, null)).toBe(false);
    expect(headersDisagree(r.message, "tools/call", "echo.say")).toBe(false);
    expect(headersDisagree(r.message, "tools/list", null)).toBe(true);
    expect(headersDisagree(r.message, null, "echo.hello")).toBe(true);
  });
});

describe("parseConfig", () => {
  const keys = JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }] });
  const signing = JSON.stringify({ ...TEST_KEY.jwk, kid: TEST_KEY.kid });
  const base = { POLYPHONY_ENVIRONMENT: "staging", CADENCE_ISSUER: "https://h.example/mcp", CADENCE_AUTHORIZATION_SERVER: "https://h.example/oauth", CADENCE_VERIFYING_KEYS: keys, CADENCE_SIGNING_KEY: signing, ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com", ACCESS_AUD: "abc123", CADENCE_SERVER_NAME: "polyphony-staging" };

  it("reads a complete staging configuration", () => {
    const c = parseConfig(base);
    expect(c.ok && c.value.access).toEqual({ teamDomain: "https://team.cloudflareaccess.com", aud: "abc123" });
  });

  it("names each problem, never a value, and treats an unfilled placeholder as missing", () => {
    expect(parseConfig({ ...base, POLYPHONY_ENVIRONMENT: "dev" })).toEqual({ ok: false, problem: "unknown-environment" });
    expect(parseConfig({ ...base, CADENCE_ISSUER: "{{mcp-url}}" })).toEqual({ ok: false, problem: "missing-issuer" });
    expect(parseConfig({ ...base, ACCESS_AUD: "{{access-aud}}" })).toEqual({ ok: false, problem: "missing-access-aud" });
    expect(parseConfig({ ...base, ACCESS_TEAM_DOMAIN: "http://team.example" })).toEqual({ ok: false, problem: "missing-access-team" });
    expect(parseConfig({ ...base, POLYPHONY_ENVIRONMENT: "production", ACCESS_AUD: undefined }).ok).toBe(true);
  });

  it("security: has no Access gate in production, even with both Access settings present", () => {
    expect(parseConfig({ ...base, POLYPHONY_ENVIRONMENT: "production" })).toMatchObject({ ok: true, value: { access: null } });
  });

  it("reads the MCP server name, required in staging and production, polyphony-local when local has none (D-367)", () => {
    const c = parseConfig(base);
    expect(c.ok && c.value.serverName).toBe("polyphony-staging");
    for (const environment of ["staging", "production"]) {
      for (const missing of [undefined, "", "{{mcp-server-name}}"]) {
        expect(parseConfig({ ...base, POLYPHONY_ENVIRONMENT: environment, CADENCE_SERVER_NAME: missing })).toEqual({ ok: false, problem: "missing-server-name" });
      }
    }
    for (const bad of ["Robin", "a", "-lead", "trail-", "has space", "under_score", "x".repeat(41)]) {
      expect(parseConfig({ ...base, CADENCE_SERVER_NAME: bad }), bad).toEqual({ ok: false, problem: "bad-server-name" });
    }
    const local = parseConfig({ ...base, POLYPHONY_ENVIRONMENT: "local", CADENCE_SERVER_NAME: undefined });
    expect(local.ok && local.value.serverName).toBe("polyphony-local");
  });

  it("refuses a key set with a private member and a signing key with anything but kty, crv, kid, x and d", () => {
    expect(parseKeySet(JSON.stringify({ keys: [{ ...TEST_KEY.jwk, kid: TEST_KEY.kid }] }))).toEqual({ ok: false, problem: "private-key-member" });
    expect(parseSigningKey(JSON.stringify({ ...TEST_KEY.jwk, kid: TEST_KEY.kid, use: "sig" }))).toEqual({ ok: false, problem: "malformed-signing-key" });
    expect(parseSigningKey(JSON.stringify(TEST_KEY.jwk))).toEqual({ ok: false, problem: "malformed-signing-key" });
  });
});
