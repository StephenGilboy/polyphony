// CAD-0003 PR 1: Cadence's HTTP surface as an OAuth resource server, in the
// staging project (behind the Access gate): the protected resource metadata
// a client finds from the MCP URL alone, the 401 that points at it, one
// refusal for every bad token, and the security headers on every answer.
import { liveScopes, publicScopes } from "@polyphony/counterpoint";
import { TEST_AUTHORIZATION_SERVER, TEST_ISSUER } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import { MAX_BEARER_CHARS } from "../../src/domain/auth/bearer.ts";
import { assertion, freshEnv, harness, logsOf, modernCall, post } from "../helpers.ts";

const META_PATH = "/.well-known/oauth-protected-resource/mcp";
const META_URL = `https://cadence.example.test${META_PATH}`;
const TOOLS_LIST = { jsonrpc: "2.0", id: 1, method: "tools/list" };

/** The Public Scopes of the Motifs the staging project binds (Echo, Fugue and Tonic, as staging does): all Cadence offers (D-379). */
function scopes(motifs: readonly string[] = ["echo", "fugue", "repertoire", "tonic"]): string[] {
  const p = publicScopes();
  if (!p.ok) throw new Error("no Public scopes");
  const live = liveScopes(p.value.join(" "), motifs);
  if (!live.ok) throw new Error("live scopes refused");
  return live.value;
}

/** A POST to /mcp with the Access assertion and no Authorization header at all. */
async function postNoToken(h: Awaited<ReturnType<typeof harness>>, extra: Record<string, string> = {}): Promise<Response> {
  return h.fetch(
    new Request("https://polyphony.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "cf-access-jwt-assertion": await assertion(), ...extra },
      body: JSON.stringify(TOOLS_LIST),
    }),
  );
}

async function getMetadata(method = "GET", headers: Record<string, string> = {}): Promise<Response> {
  const h = await harness();
  return h.fetch(new Request(`https://polyphony.test${META_PATH}`, { method, headers: { "cf-access-jwt-assertion": await assertion(), ...headers } }));
}

describe("given an MCP client with nothing but the MCP URL", () => {
  it("its first request gets 401 naming the metadata and the Public Scopes, with no error code", async () => {
    const h = await harness();
    const r = await postNoToken(h);
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${META_URL}", scope="${scopes().join(" ")}"`);
    expect(h.authority.calls).toHaveLength(0);
  });

  it("the metadata names this environment's MCP URL byte for byte, its Fermata issuer, the Public Scopes and header-only tokens", async () => {
    const r = await getMetadata();
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/json");
    expect(await r.json()).toEqual({
      resource: TEST_ISSUER,
      authorization_servers: [TEST_AUTHORIZATION_SERVER],
      scopes_supported: scopes(),
      bearer_methods_supported: ["header"],
    });
  });

  it("security: the metadata never names offline_access or a Private Scope", async () => {
    const doc = (await (await getMetadata()).json()) as { scopes_supported: string[] };
    expect(doc.scopes_supported).not.toContain("offline_access");
    expect(doc.scopes_supported.every((s) => scopes().includes(s))).toBe(true);
  });

  it("security: given Tonic alone bound, then the metadata and the 401 offer tonic:read and Cadence's own cadence:read only, never antiphon:send or fugue:respond (D-379, D-433)", async () => {
    const h = await harness(freshEnv({}, { MOTIF_ECHO: undefined, MOTIF_FUGUE: undefined, MOTIF_REPERTOIRE: undefined }));
    const doc = (await (await h.fetch(new Request(`https://polyphony.test${META_PATH}`, { headers: { "cf-access-jwt-assertion": await assertion() } }))).json()) as { scopes_supported: string[] };
    expect(doc.scopes_supported).toEqual(["cadence:read", "tonic:read"]);
    expect((await postNoToken(h)).headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${META_URL}", scope="cadence:read tonic:read"`);
  });

  it("given a Motif newly bound, then its Public Scopes are offered, and a binding Counterpoint can't name adds none (D-379)", async () => {
    const h = await harness(freshEnv({ MOTIF_FUGUE: "TEST_RECORDING_ECHO", MOTIF_Bad: "TEST_RECORDING_ECHO" }));
    const doc = (await (await h.fetch(new Request(`https://polyphony.test${META_PATH}`, { headers: { "cf-access-jwt-assertion": await assertion() } }))).json()) as { scopes_supported: string[] };
    expect(doc.scopes_supported).toEqual(scopes(["echo", "fugue", "repertoire", "tonic"]));
    expect(doc.scopes_supported).toEqual(["cadence:read", "echo:read", "fugue:read", "fugue:respond", "repertoire:join", "repertoire:read", "tonic:read"]);
  });

  it("HEAD gets the metadata's headers with no body; any other method but OPTIONS gets 405", async () => {
    const head = await getMetadata("HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    for (const method of ["POST", "PUT", "DELETE"]) {
      const r = await getMetadata(method);
      expect(r.status, method).toBe(405);
      expect(r.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
    }
  });
});

describe("CORS (D-290)", () => {
  it("the metadata is readable from any origin, without credentials, and preflights allow MCP-Protocol-Version", async () => {
    const get = await getMetadata("GET", { origin: "https://client.example" });
    expect(get.status).toBe(200);
    expect(get.headers.get("access-control-allow-origin")).toBe("*");
    expect(get.headers.get("access-control-allow-credentials")).toBeNull();
    const pre = await getMetadata("OPTIONS", { origin: "https://client.example", "access-control-request-method": "GET", "access-control-request-headers": "mcp-protocol-version" });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("*");
    expect(pre.headers.get("access-control-allow-methods")).toBe("GET, HEAD");
    expect(pre.headers.get("access-control-allow-headers")).toBe("MCP-Protocol-Version");
    expect(pre.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("security: /mcp answers no preflight and still refuses a foreign Origin before any authentication", async () => {
    const h = await harness();
    const pre = await h.fetch(new Request("https://polyphony.test/mcp", { method: "OPTIONS", headers: { origin: "https://client.example", "access-control-request-method": "POST" } }));
    expect(pre.status).toBe(405);
    expect(pre.headers.get("access-control-allow-origin")).toBeNull();
    const r = await post(h, TOOLS_LIST, { origin: "https://client.example" });
    expect(r.status).toBe(403);
    expect(h.authority.calls).toHaveLength(0);
  });
});

describe("security: the Access gate stays in front of both paths on staging", () => {
  it("the metadata without an Access assertion gets 403, with no metadata in the body", async () => {
    const h = await harness();
    const r = await h.fetch(new Request(`https://polyphony.test${META_PATH}`));
    expect(r.status).toBe(403);
    expect(await r.text()).not.toContain("authorization_servers");
  });
});

describe("security: one refusal for every bad token", () => {
  const refused = `Bearer error="invalid_token", resource_metadata="${META_URL}"`;

  it("a garbage token and a token the authority doesn't know get byte-identical 401s", async () => {
    const h = await harness();
    const a = await post(h, TOOLS_LIST, { authorization: "Bearer garbage-not-a-token-0000" });
    const b = await post(h, TOOLS_LIST, { authorization: "Bearer polyphony-testkit-synthetic-claims.nobody" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.headers.get("www-authenticate")).toBe(refused);
    expect(b.headers.get("www-authenticate")).toBe(refused);
    expect(await a.text()).toBe(await b.text());
  });

  it.each([
    ["another scheme", "Basic dXNlcjpwYXNz"],
    ["two Authorization headers", "Bearer polyphony-testkit-synthetic-claims.reader, Bearer polyphony-testkit-synthetic-claims.all"],
    ["a token over the bound", `Bearer ${"a".repeat(MAX_BEARER_CHARS + 1)}`],
    ["the scheme alone", "Bearer"],
    ["an empty header", ""],
  ])("%s gets the same 401 invalid_token, and the authority never sees it", async (_what, authorization) => {
    const h = await harness();
    const r = await post(h, TOOLS_LIST, { authorization });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBe(refused);
    expect(h.authority.calls).toHaveLength(0);
  });

  it("a token only in a cookie is no token at all", async () => {
    const h = await harness();
    const r = await postNoToken(h, { cookie: "token=polyphony-testkit-synthetic-claims.reader" });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).not.toContain("error=");
  });

  it("403 insufficient_scope names the metadata too", async () => {
    const h = await harness();
    const call = modernCall("echo.say", { text: "x" });
    const r = await post(h, call.body, { ...call.headers, authorization: "Bearer polyphony-testkit-synthetic-claims.other" });
    expect(r.status).toBe(403);
    expect(r.headers.get("www-authenticate")).toBe(`Bearer error="insufficient_scope", scope="echo:read", resource_metadata="${META_URL}"`);
  });

  it("the token is in no log line", async () => {
    const h = await harness();
    const token = "garbage-sentinel-token-7f3a";
    const { lines } = await logsOf(() => post(h, TOOLS_LIST, { authorization: `Bearer ${token}` }));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain(token);
  });
});

describe("security: the headers on every answer (FU-462)", () => {
  it("/mcp's answers are nosniff and no-store: a refusal, a 404, and a served tools/list", async () => {
    const h = await harness();
    const answers = [
      await postNoToken(h),
      await post(h, TOOLS_LIST, {}, "https://polyphony.test/mcpx"),
      await post(h, TOOLS_LIST),
    ];
    expect(answers.map((r) => r.status)).toEqual([401, 404, 200]);
    for (const r of answers) {
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("the metadata is nosniff and public for a short time; its preflight is nosniff and no-store", async () => {
    const r = await getMetadata();
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("cache-control")).toBe("public, max-age=300");
    const pre = await getMetadata("OPTIONS");
    expect(pre.headers.get("x-content-type-options")).toBe("nosniff");
    expect(pre.headers.get("cache-control")).toBe("no-store");
  });
});
