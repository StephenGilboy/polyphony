// CAD-0002 acceptance: what Cadence answers before anything else (D-44),
// the live probe's view of it (FU-381), and the TokenAuthority seam CAD-0010
// fills, in the staging project.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { authorityFor } from "../src/shell/authority.ts";
import { createCadence } from "../src/shell/mcp.ts";
import { assertion, freshEnv, harness, post, teamKey } from "./helpers.ts";

const worker = (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default;

describe("paths, methods and scheme", () => {
  it("answers 404 to /mcpx, /mcp%2Fx, /MCP, /mcp/ and the metadata path's variants", async () => {
    const h = await harness();
    const meta = "/.well-known/oauth-protected-resource/mcp";
    for (const path of ["/mcpx", "/mcp%2Fx", "/MCP", "/mcp/", "/", "/.well-known/oauth-protected-resource", `${meta}x`, `${meta}/`, meta.toUpperCase(), "/.well-known/oauth-protected-resource%2Fmcp"]) {
      const r = await post(h, { jsonrpc: "2.0", id: 1, method: "ping" }, {}, `https://polyphony.test${path}`);
      expect(r.status, path).toBe(404);
    }
    expect(h.authority.calls).toHaveLength(0);
  });

  it("answers 405 to GET and DELETE on /mcp", async () => {
    const h = await harness();
    for (const method of ["GET", "DELETE", "OPTIONS", "PUT"]) {
      const r = await h.fetch(new Request("https://polyphony.test/mcp", { method }));
      expect(r.status, method).toBe(405);
      expect(r.headers.get("allow")).toBe("POST");
      expect(r.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("answers plain HTTP with an error, never a redirect", async () => {
    const h = await harness();
    const r = await post(h, { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "http://polyphony.test" }, "http://polyphony.test/mcp");
    expect(r.status).toBe(400);
    expect(r.headers.get("location")).toBeNull();
  });

  it("answers a body that isn't JSON or isn't application/json with an error, before the authority", async () => {
    const h = await harness();
    expect((await post(h, "{not json")).status).toBe(400);
    expect((await post(h, [{ jsonrpc: "2.0", id: 1, method: "ping" }])).status).toBe(400);
    expect((await post(h, "{}", { "content-type": "text/plain" })).status).toBe(415);
  });
});

describe("the live probe's requests (CI's Access pair, GET on every route-table path)", () => {
  it("get 405 on /mcp before the Access check, and the metadata once Access has admitted them (CAD-0003)", async () => {
    const pair = { "cf-access-client-id": "ci", "cf-access-client-secret": "ci" };
    const mcp = await worker.fetch(new Request("https://polyphony.test/mcp", { headers: pair }));
    expect(mcp.status).toBe(405);
    // At the edge, Access turns CI's pair into an assertion; the testkit team's stands in for it.
    const h = await harness();
    const meta = await h.fetch(new Request("https://polyphony.test/.well-known/oauth-protected-resource/mcp", { headers: { ...pair, "cf-access-jwt-assertion": await assertion() } }));
    expect(meta.status).toBe(200);
  });
});

describe("the TokenAuthority seam (CAD-0010 replaces src/shell/access_authority/index.ts only)", () => {
  it("staging's entry uses the Access authority, which refuses every token with 401 until CAD-0010, after the Access gate", async () => {
    const key = await teamKey();
    const cadence = createCadence({ authority: authorityFor("staging"), fetchCerts: async () => key.jwksJson });
    const r = await cadence.fetch(
      new Request("https://polyphony.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer anything", "cf-access-jwt-assertion": await assertion() },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      freshEnv(),
    );
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBe('Bearer error="invalid_token", resource_metadata="https://cadence.example.test/.well-known/oauth-protected-resource/mcp"');
  });

  it("staging's deployed entry refuses a request without an Access assertion with 403", async () => {
    const r = await worker.fetch(new Request("https://polyphony.test/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(r.status).toBe(403);
  });

  it("has no authority outside staging (tests and the dev entry inject one)", () => {
    expect(authorityFor("production")).toBeUndefined();
    expect(authorityFor("local")).toBeUndefined();
    expect(authorityFor("staging")).toBeDefined();
  });
});
