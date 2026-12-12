// CAD-0002 acceptance: what Cadence answers before anything else (D-44),
// the live probe's view of it (FU-381), and the TokenAuthority seam Fermata
// fills (CAD-0003 PR 2), in the staging project.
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

describe("the TokenAuthority seam: Fermata over the FERMATA binding (CAD-0003 PR 2, D-291)", () => {
  const callCount = async () => (freshEnv().FERMATA as { callCount(): Promise<number> }).callCount();
  const ask = async (token: string, headers: Record<string, string> = {}) => {
    const key = await teamKey();
    const cadence = createCadence({ authority: authorityFor(freshEnv()), fetchCerts: async () => key.jwksJson });
    return cadence.fetch(
      new Request("https://polyphony.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "cf-access-jwt-assertion": await assertion(), ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }),
    );
  };

  it("staging's entry asks Fermata, after the Access gate: a refused token is the one 401 invalid_token", async () => {
    const r = await ask("fermata-refused");
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toMatch(/^Bearer error="invalid_token", resource_metadata=/);
  });

  it("security: a Fermata that throws or answers ill-shaped gets 503 with no challenge, never a 401 or a pass", async () => {
    for (const token of ["fermata-throws", "fermata-ill-shaped", "fermata-extra-key"]) {
      const r = await ask(token);
      expect(r.status, token).toBe(503);
      expect(r.headers.get("www-authenticate"), token).toBeNull();
      expect(await r.text(), token).not.toContain("echo");
    }
  });

  it("security: given a visitor's Grant holding a Private Scope, Cadence's own held-Scope check refuses it with the one 401, byte for byte a refused token's (D-290)", async () => {
    const held = await ask("fermata-held-private");
    const refused = await ask("fermata-refused");
    expect(held.status).toBe(401);
    expect([...held.headers.entries()].filter(([k]) => k !== "date")).toEqual([...refused.headers.entries()].filter(([k]) => k !== "date"));
    expect(await held.text()).toBe(await refused.text());
  });

  it("security: nothing is cached: given a token granted and then revoked, the second call is the one 401 and Fermata is asked both times (D-291, D-34)", async () => {
    const count = async () => (freshEnv().FERMATA as { callCount(t: string): Promise<number> }).callCount("fermata-revoked-after-first");
    const before = await count();
    // One Cadence, so one authority: a cache inside it would answer the second call from the first.
    const key = await teamKey();
    const cadence = createCadence({ authority: authorityFor(freshEnv()), fetchCerts: async () => key.jwksJson });
    const call = async () =>
      cadence.fetch(
        new Request("https://polyphony.test/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer fermata-revoked-after-first", "cf-access-jwt-assertion": await assertion() },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
        freshEnv({ MOTIF_ECHO: "TEST_RECORDING_ECHO" }),
      );
    const first = await call();
    const second = await call();
    expect(first.status).toBe(200);
    expect(second.status).toBe(401);
    expect(second.headers.get("www-authenticate")).toMatch(/^Bearer error="invalid_token"/);
    expect((await count()) - before).toBe(2);
  });

  it("security: no Access assertion gets 403 on /mcp and the metadata before Fermata is asked", async () => {
    const before = await callCount();
    const key = await teamKey();
    const cadence = createCadence({ authority: authorityFor(freshEnv()), fetchCerts: async () => key.jwksJson });
    const mcp = await cadence.fetch(
      new Request("https://polyphony.test/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer fermata-reader" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }),
      freshEnv(),
    );
    const meta = await cadence.fetch(new Request("https://polyphony.test/.well-known/oauth-protected-resource/mcp"), freshEnv());
    expect([mcp.status, meta.status]).toEqual([403, 403]);
    expect(await callCount()).toBe(before);
  });

  it("staging's deployed entry refuses a request without an Access assertion with 403", async () => {
    const r = await worker.fetch(new Request("https://polyphony.test/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(r.status).toBe(403);
  });

  it("has Fermata's authority in staging and production only, and none without the binding or a well-formed Owner SubjectId (503)", () => {
    const env = freshEnv();
    expect(authorityFor({ ...env, POLYPHONY_ENVIRONMENT: "production" })).toBeDefined();
    expect(authorityFor(env)).toBeDefined();
    expect(authorityFor({ ...env, POLYPHONY_ENVIRONMENT: "local" })).toBeUndefined();
    expect(authorityFor({ ...env, FERMATA: undefined })).toBeUndefined();
    expect(authorityFor({ ...env, FERMATA: { validateToken: "not a function" } })).toBeUndefined();
    expect(authorityFor({ ...env, CADENCE_OWNER_SUBJECT_ID: undefined })).toBeUndefined();
    expect(authorityFor({ ...env, CADENCE_OWNER_SUBJECT_ID: "not-a-subject-id" })).toBeUndefined();
  });
});
