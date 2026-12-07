// The OQ-14 probe Worker (INFRA-0005): a stand-in for Cadence and Fermata on
// D-44's staging paths, built on the same library Fermata will use
// (@cloudflare/workers-oauth-provider, D-08). It records, per request, what
// arrived (worker/record.mjs), refuses anything without a verified Access
// JWT (defence in depth, as each real Worker will), and otherwise serves
// OAuth metadata, registration, an authorization that approves at once
// (only Stephen reaches it, behind Access), tokens, and an MCP endpoint with
// one no-op tool. Deployed only by deploy.sh, to staging only.
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { verifyAccessJwt } from "./jwt.mjs";
import { recordFor } from "./record.mjs";

const PROTOCOL = "2025-06-18";

function rpc(id, result) {
  return Response.json({ jsonrpc: "2.0", id, result });
}

export const mcpHandler = {
  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });
    let msg;
    try { msg = await request.json(); } catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, { status: 400 }); }
    if (msg.id === undefined) return new Response(null, { status: 202 });
    switch (msg.method) {
      case "initialize":
        return rpc(msg.id, { protocolVersion: msg.params?.protocolVersion ?? PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "access-probe", version: "0.0.0" } });
      case "tools/list":
        return rpc(msg.id, { tools: [{ name: "probe_noop", description: "Does nothing; proves the call got through.", inputSchema: { type: "object", properties: {} } }] });
      case "tools/call":
        return rpc(msg.id, { content: [{ type: "text", text: "ok" }] });
      case "ping":
        return rpc(msg.id, {});
      default:
        return Response.json({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } });
    }
  },
};

export const authorizeHandler = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/oauth/authorize") return new Response("not found", { status: 404 });
    const req = await env.OAUTH_PROVIDER.parseAuthRequest(request);
    const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({ request: req, userId: "probe", metadata: {}, scope: req.scope, props: {} });
    return Response.redirect(redirectTo, 302);
  },
};

// The protected resource is the staging host's /mcp, from the deploy's
// PROBE_ORIGIN; one provider per origin for the isolate's life.
const providers = new Map();
export function providerFor(origin) {
  if (!providers.has(origin)) {
    providers.set(origin, new OAuthProvider({
      apiRoute: "/mcp",
      apiHandler: mcpHandler,
      defaultHandler: authorizeHandler,
      authorizeEndpoint: "/oauth/authorize",
      tokenEndpoint: "/oauth/token",
      clientRegistrationEndpoint: "/oauth/register",
      scopesSupported: ["probe"],
      resourceMetadata: { resource: `${origin}/mcp` },
    }));
  }
  return providers.get(origin);
}

/** Cached for the isolate's life; the team's keys rotate rarely. */
let certs = null;
const jwksFor = (env) => () => (certs ??= fetch(`${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`).then((r) => (r.ok ? r.json() : Promise.reject(new Error("certs")))));

export function makeProbe({ jwks = jwksFor, log = (r) => console.log(JSON.stringify(r)) } = {}) {
  return {
    async fetch(request, env, ctx) {
      const verdict = await verifyAccessJwt(request.headers.get("cf-access-jwt-assertion"), { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD, jwks: jwks(env) });
      log(recordFor(request, verdict));
      if (!verdict.verified) return new Response("refused: no valid Access JWT for this application", { status: 403 });
      return providerFor(env.PROBE_ORIGIN).fetch(request, env, ctx);
    },
  };
}

export default makeProbe();
