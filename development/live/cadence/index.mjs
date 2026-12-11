// Cadence's request gates on staging, replayed over the network through
// Access with CI's pair (B2, B19; CAD-0002, D-44): the smoke (an MCP
// initialize reaches Cadence and gets its own 401 Bearer challenge naming
// the protected resource metadata, since no Polyphony token exists before
// Fermata, FU-460), the metadata itself (CAD-0003, D-290), then each refusal
// in the order of edge/workers/cadence/src/domain/request.ts: path, method,
// a token in the query, a foreign Origin, the content type, the size
// (declared and streamed), then bad bearers and a forged assertion (401 or
// 403, never a Tool), no oracle between a garbage token and a forged one,
// and the security headers on every answer.
// The suite holds no Polyphony token: every bearer here is made up.
import { refusedBy, workerReason } from "../lib/http.mjs";

const JSON_TYPE = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const INITIALIZE = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "polyphony-live-checks", version: "1" } } });
const TOOLS_LIST = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
const GARBAGE_BEARER = "Bearer garbage-not-a-token-0000";
// JWT-shaped, signed by nobody: {"alg":"ES256","typ":"JWT"}.{"aud":"x"}.
const FORGED_JWT = "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJhdWQiOiJ4In0.forged";

// Cadence's protocol bound, read where it is defined (no number copied), and
// loaded only when a size scenario runs.
const maxRequestBytes = async () => (await import("../../../edge/workers/cadence/src/domain/limits.ts")).MAX_REQUEST_BYTES;
// The metadata's path, read where Cadence defines it.
const metadataPath = async () => (await import("../../../edge/workers/cadence/src/domain/auth/metadata.ts")).METADATA_PATH;

const post = (ctx, { path = "/mcp", headers = {}, body = INITIALIZE } = {}) => ctx.http.request(ctx.url(path), { method: "POST", headers: { ...JSON_TYPE, ...headers }, body, withAccess: true });
const shape = (res) => `${res.status}${refusedBy(res) === "worker" ? ` (${workerReason(res)})` : refusedBy(res) === "access" ? " from Access" : ""}`;
/** Cadence's own refusal: this status and reason word in its JSON body. */
const cadenceRefused = (res, status, reason) => res.status === status && workerReason(res) === reason;
const leaksTools = (res) => /"tools"\s*:|inputSchema/.test(res.body);

function expect(checks) {
  const bad = checks.filter((c) => !c.ok).map((c) => c.detail);
  return bad.length ? { ok: false, detail: bad.join("; ") } : { ok: true, detail: checks.map((c) => c.detail).join("; ") };
}

const scenario = (name, title, run) => ({ id: `cadence.${name}`, title, boundary: "B2", environments: ["staging"], needs: ["access"], run });

export const scenarios = [
  scenario("smoke", "Given staging, when an MCP client sends initialize through Access with CI's pair and no token, then Cadence itself answers 401 with a Bearer challenge naming its protected resource metadata", async (ctx) => {
    const res = await post(ctx);
    const header = res.header("www-authenticate") ?? "";
    const challenge = /^Bearer\b/.test(header);
    const names = header.includes(`resource_metadata="${ctx.url(await metadataPath())}"`) && !header.includes("error=");
    const ok = cadenceRefused(res, 401, "no_token") && challenge && names;
    return { ok, detail: ok ? "401 (no_token) with a Bearer challenge naming the metadata" : `answered ${shape(res)}${challenge ? "" : ", no Bearer challenge in WWW-Authenticate"}${names ? "" : ", the challenge doesn't name this host's metadata (or carries an error code)"}` };
  }),
  scenario("metadata", "Given staging, when a client GETs the protected resource metadata, then it names this host's /mcp as the resource and this host's Fermata as the only authorization server, with no offline_access", async (ctx) => {
    const res = await ctx.http.request(ctx.url(await metadataPath()), { withAccess: true });
    let doc;
    try {
      doc = JSON.parse(res.body);
    } catch {
      doc = undefined;
    }
    const checks = [
      { ok: res.status === 200, detail: `status ${shape(res)}` },
      { ok: doc?.resource === ctx.url("/mcp"), detail: "resource is this host's /mcp, byte for byte" },
      { ok: Array.isArray(doc?.authorization_servers) && doc.authorization_servers.length === 1 && doc.authorization_servers[0] === ctx.url("/oauth"), detail: "one authorization server, this host's /oauth" },
      { ok: Array.isArray(doc?.scopes_supported) && doc.scopes_supported.length > 0 && doc.scopes_supported.every((s) => typeof s === "string" && /^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/.test(s)), detail: "scopes_supported holds only Scope names (no offline_access)" },
      { ok: JSON.stringify(doc?.bearer_methods_supported) === '["header"]', detail: "bearer_methods_supported is header only" },
    ];
    return expect(checks);
  }),
  scenario("path-variants", "Given staging, when a request names /mcpx, /mcp/x or a variant of the metadata's path, then Cadence answers 404 (only /mcp and the metadata path exactly are served)", async (ctx) => {
    const checks = [];
    const meta = await metadataPath();
    for (const path of ["/mcpx", "/mcp/x", `${meta}x`, `${meta}/`]) {
      const res = await ctx.http.request(ctx.url(path), { withAccess: true });
      checks.push({ ok: cadenceRefused(res, 404, "not_found"), detail: `${path}: ${shape(res)}` });
    }
    return expect(checks);
  }),
  scenario("get-refused", "Given staging, when a request GETs /mcp, then Cadence answers 405 with Allow: POST", async (ctx) => {
    const res = await ctx.http.request(ctx.url("/mcp"), { withAccess: true });
    const allow = (res.header("allow") ?? "").trim().toUpperCase() === "POST";
    return { ok: cadenceRefused(res, 405, "method_not_allowed") && allow, detail: `GET: ${shape(res)}${allow ? ", Allow: POST" : ", Allow header not POST"}` };
  }),
  scenario("query-token", "Given staging, when a request puts access_token in the query (any case), then Cadence answers 400 and never reads it", async (ctx) => {
    const checks = [];
    for (const q of ["access_token", "ACCESS_TOKEN", "Access_Token"]) {
      const res = await post(ctx, { path: `/mcp?${q}=garbage-not-a-token` });
      checks.push({ ok: cadenceRefused(res, 400, "token_in_query"), detail: `?${q}=: ${shape(res)}` });
    }
    return expect(checks);
  }),
  scenario("foreign-origin", "Given staging, when a request carries a foreign Origin, then Cadence answers 403 before any authentication", async (ctx) => {
    const res = await post(ctx, { headers: { origin: "https://attacker.example.test" } });
    return { ok: cadenceRefused(res, 403, "origin"), detail: `foreign Origin: ${shape(res)}` };
  }),
  scenario("content-type", "Given staging, when a request is text/plain, then Cadence answers 415", async (ctx) => {
    const res = await post(ctx, { headers: { "content-type": "text/plain" } });
    return { ok: cadenceRefused(res, 415, "content_type"), detail: `text/plain: ${shape(res)}` };
  }),
  scenario("oversize-declared", "Given staging, when a request declares a body over Cadence's bound, then Cadence answers 413 before reading it", async (ctx) => {
    const res = await post(ctx, { body: "x".repeat((await maxRequestBytes()) + 1) });
    return { ok: cadenceRefused(res, 413, "too_large"), detail: `declared over the bound: ${shape(res)}` };
  }),
  scenario("oversize-streamed", "Given staging, when a request streams a body over Cadence's bound with no length, then Cadence refuses it with 413", async (ctx) => {
    const max = await maxRequestBytes();
    const chunk = new Uint8Array(64 * 1024).fill(0x20);
    let sent = 0;
    const body = new ReadableStream({
      pull(c) {
        if (sent > max) return c.close();
        sent += chunk.byteLength;
        c.enqueue(chunk);
      },
    });
    const res = await post(ctx, { body });
    return { ok: cadenceRefused(res, 413, "too_large"), detail: `streamed over the bound: ${shape(res)}` };
  }),
  scenario("bad-bearers", "Given staging, when a request carries a garbage bearer, a forged JWT or a forged Access assertion, then it gets 401 or 403 and no Tool", async (ctx) => {
    const checks = [];
    for (const [what, headers] of [
      ["garbage bearer", { authorization: GARBAGE_BEARER }],
      ["forged JWT bearer", { authorization: `Bearer ${FORGED_JWT}` }],
      ["forged Cf-Access-Jwt-Assertion", { "cf-access-jwt-assertion": FORGED_JWT }],
    ]) {
      const res = await post(ctx, { headers, body: TOOLS_LIST });
      const ok = (res.status === 401 || res.status === 403) && !leaksTools(res);
      checks.push({ ok, detail: `${what}: ${shape(res)}${leaksTools(res) ? ", with Tools in the body" : ""}` });
    }
    return expect(checks);
  }),
  scenario("no-oracle", "Given staging, when one request has a garbage token and another a forged JWT, then both get the same 401 invalid_token status, body and challenge", async (ctx) => {
    const garbage = await post(ctx, { headers: { authorization: GARBAGE_BEARER }, body: TOOLS_LIST });
    const forged = await post(ctx, { headers: { authorization: `Bearer ${FORGED_JWT}` }, body: TOOLS_LIST });
    const same = garbage.status === forged.status && garbage.body === forged.body && garbage.header("www-authenticate") === forged.header("www-authenticate");
    const invalid = /error="invalid_token"/.test(garbage.header("www-authenticate") ?? "");
    return { ok: same && invalid && garbage.status === 401, detail: same ? `both ${shape(garbage)}${invalid ? "" : ", without invalid_token"}` : `garbage token: ${shape(garbage)}; forged JWT: ${shape(forged)}; they differ` };
  }),
  scenario("headers", "Given staging, when Cadence answers /mcp or the metadata, then every answer is nosniff, /mcp's is never stored and the metadata's is public for a short time", async (ctx) => {
    const refused = await post(ctx, { body: TOOLS_LIST });
    const meta = await ctx.http.request(ctx.url(await metadataPath()), { withAccess: true });
    const checks = [
      { ok: refused.header("x-content-type-options") === "nosniff", detail: "/mcp: nosniff" },
      { ok: refused.header("cache-control") === "no-store", detail: "/mcp: no-store" },
      { ok: meta.header("x-content-type-options") === "nosniff", detail: "metadata: nosniff" },
      { ok: /^public, max-age=\d+$/.test(meta.header("cache-control") ?? ""), detail: "metadata: public, max-age" },
    ];
    return expect(checks);
  }),
];
