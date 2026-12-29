// Cadence's request pipeline (CAD-0002). The shell reads the request, the
// clock, the env and the Motifs, and writes one log line; every access
// decision is a domain function's or Counterpoint's (D-24, D-30).
//
// For each request, in order (each refusal wins over every later step):
//   1. classify it before any IO (domain/request.ts): 404, 400, 405, 403,
//      415, 413; the route is /mcp, the protected resource metadata, or the
//      metadata's CORS preflight (CAD-0003, D-290);
//   2. the environment: anything unknown gets 503, as does a configuration
//      problem;
//   3. on staging, the Access gate: a missing or bad Cf-Access-Jwt-Assertion,
//      or certs that can't be fetched, get 403 with no detail;
//   then the metadata (GET/HEAD) or its preflight is answered, and /mcp goes on:
//   4. the claim keys (once per isolate): 503 while missing or mismatched;
//   5. the body, read within MAX_REQUEST_BYTES (413), one JSON-RPC message;
//      Mcp-Method / Mcp-Name headers that disagree with it get 400;
//   6. the bearer token: none gets 401 naming the metadata and the Public
//      Scopes of the bound Motifs (D-379); a malformed one, or one the
//      TokenAuthority refuses, gets the one 401 invalid_token (CAD-0003); when Fermata can't answer (thrown,
//      timed out, ill-shaped), 503, never a 401 or a pass (D-291);
//   7. tools/list and tools/call: this isolate's registry snapshot
//      (shell/registry/snapshot.ts, CAD-0007): no usable Health policy is
//      503; a list needs a usable snapshot (else 503) and shows the Tools of
//      routable Motifs, beside Cadence's own (listedTools, CAD-0008); a
//      call of Cadence's own Tool is checked by Counterpoint's OwnTools in
//      the same order and answered from the snapshot; every other goes through
//      Counterpoint's one ordered check (checkCall, D-60) against the
//      snapshot's routing table before the SDK runs: no snapshot or one too
//      old is 503 for every name; 403 insufficient_scope and the unknown-Tool
//      error are HTTP answers, the same in every state; a Motif that can't
//      take calls now gets the fixed "temporarily unavailable" Tool result;
//      no Motif is contacted for any of these;
//   8. the MCP SDK (createMcpHandler, 2026-07-28 with the stateless 2025-era
//      fallback) with a fresh server per request that lists only the visible
//      Tools; its tools/call signs the claims already computed and calls the
//      Motif over its binding with (claims, tool, arguments) and, on a
//      2026-07-28 request, only the client's declared capabilities and a
//      retried call's requestState and inputResponses, unchecked; a
//      Motif's form goes back only to a client that declared forms
//      (CAD-0012), every other caller gets a plain refusal. The call of a
//      Tool that may write is held to its end, for as long as its claims
//      live, and its timeout says the change may have gone through
//      (CAD-0013, D-404). A Tool that can change the public blog is called
//      only once Fermata has stored an Owner notice (FER-0027, D-467).
// Every answer carries nosniff; every answer but the metadata is no-store
// (D-290, FU-462).
import { type FetchCerts, accessGate, fetchTeamCerts } from "@polyphony/access-gate";
import { type AllowedCall, type CallContext, type HealthPolicy, type ToolSpec, liveScopes, publicScopes } from "@polyphony/counterpoint";
import { Server, createMcpHandler } from "@modelcontextprotocol/server";
import { type CadenceConfig, type ConfigProblem, type Parsed, parseConfig } from "../domain/config.ts";
import { bearerToken } from "../domain/auth/bearer.ts";
import { metadataUrl, protectedResourceMetadata } from "../domain/auth/metadata.ts";
import { type Answer, HEADER_MISMATCH, INTERNAL, MOTIF_UNAVAILABLE_RESULT, RPC, callRefusal, missingToken, plain, refusedToken, registryUnavailable } from "../domain/errors.ts";
import { type LimitOutcome, tooManyRequests } from "../domain/grant_limit.ts";
import { reportDue } from "../domain/last_used.ts";
import { MAX_REQUEST_BYTES, MOTIF_TIMEOUT_MS } from "../domain/limits.ts";
import { TOOLS_LIST_CACHE, mcpTools } from "../domain/listing.ts";
import { OWN_MOTIF } from "../domain/own_tools/manifest.ts";
import { METADATA_CORS, METADATA_PREFLIGHT, classifyRequest } from "../domain/request.ts";
import { elicitationOffer } from "../domain/elicitation/offer.ts";
import { GENERIC_FAILURE } from "../domain/result.ts";
import { type RpcMessage, headersDisagree, parseRpc } from "../domain/rpc.ts";
import type { TokenAuthority } from "./authority.ts";
import { keysFor } from "./keys.ts";
import { type RequestLog, cadenceLog, logCadence, newRequestLog, writeRequestLog } from "./log.ts";
import { checkGrantLimit } from "./grant_limit.ts";
import { callMotif } from "./call_motif.ts";
import { boundMotifIds } from "./motifs.ts";
import { listedTools, ownAnswer } from "./own_tools/own_tools.ts";
import { breakersFor, recordCall } from "./breakers.ts";
import { snapshotFor } from "./registry/snapshot.ts";

export type CadenceOptions = {
  /** The TokenAuthority, or none (every request past the gates then gets 503). */
  readonly authority: TokenAuthority | undefined;
  /** How the Access gate fetches the team's certs (tests pass a fake; Access is outside the local runtime, D-27). */
  readonly fetchCerts?: FetchCerts;
  /** The Motif timeout (tests shorten it); MOTIF_TIMEOUT_MS otherwise. */
  readonly motifTimeoutMs?: number;
  /** How long a write's call is held from its start (tests shorten it); until its claims expire otherwise. */
  readonly writeHoldMs?: number;
  /** How long Fermata has to store an Owner notice or take its end (tests shorten it); AUTHORITY_TIMEOUT_MS otherwise. */
  readonly noticeTimeoutMs?: number;
  /** The clock for last-used, in Unix seconds (tests move it); the Worker's otherwise. */
  readonly nowSeconds?: () => number;
};

/** The part of the Workers ExecutionContext Cadence uses: work that may finish after the answer. */
export type WaitUntil = { waitUntil(promise: Promise<unknown>): void };

export type Cadence = { fetch(request: Request, env: Record<string, unknown>, ctx?: WaitUntil): Promise<Response> };

const configs = new WeakMap<object, Parsed<CadenceConfig>>();

export function configFor(env: Record<string, unknown>): Parsed<CadenceConfig> {
  let c = configs.get(env);
  if (c === undefined) {
    c = parseConfig(env);
    configs.set(env, c);
  }
  return c;
}

const JSON_HEADERS = { "content-type": "application/json" };

/** The metadata may be cached briefly by anyone; nothing else Cadence answers may be stored (D-290). */
const METADATA_CACHE = "public, max-age=300";

/** Every answer's security headers: never sniffed; never stored unless it is the metadata. */
function withSecurityHeaders(response: Response, cacheable: boolean): Response {
  const headers = new Headers(response.headers);
  headers.set("x-content-type-options", "nosniff");
  headers.set("cache-control", cacheable ? METADATA_CACHE : "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function respond(answer: Answer, id: RpcMessage["id"]): Response {
  const body =
    answer.rpcError === null
      ? { error: answer.reason }
      : { jsonrpc: "2.0", id: id ?? null, error: answer.rpcError };
  return new Response(JSON.stringify(body), { status: answer.status, headers: { ...JSON_HEADERS, ...answer.headers } });
}

type Body = { ok: true; text: string } | { ok: false; reason: "too_large" | "unreadable" };

/** The body as text, refused once it passes `max` bytes, whatever Content-Length said. */
async function readBody(request: Request, max: number): Promise<Body> {
  if (request.body === null) return { ok: true, text: "" };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(all) };
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}

type Prepared = {
  readonly tools: ToolSpec[] | null;
  readonly call: AllowedCall | null;
  /** Whether the call's Tool may write (D-404). */
  readonly mayWrite?: boolean;
  /** The Tool Counterpoint found but whose Motif can't take calls now: answered with the fixed result, no Motif contacted. */
  readonly unavailable?: string;
  /** A call of Cadence's own Tool, allowed, and the text it answers (CAD-0008): no Motif contacted. */
  readonly own?: { readonly tool: string; readonly text: string };
};

export function createCadence(options: CadenceOptions): Cadence {
  const gate = accessGate(options.fetchCerts ?? fetchTeamCerts);
  const motifTimeoutMs = options.motifTimeoutMs ?? MOTIF_TIMEOUT_MS;
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  /** When this isolate last reported each Grant's use (D-09). */
  const reported = new Map<string, number>();

  async function serve(request: Request, env: Record<string, unknown>, log: RequestLog, started: number, used: { grant?: string }, execution: WaitUntil | undefined): Promise<{ response: Response; answer?: Answer; outcome?: LimitOutcome | "lockdown"; cacheable?: true }> {
    const refuse = (answer: Answer, id?: RpcMessage["id"]) => ({ response: respond(answer, id), answer });
    const environment = env.POLYPHONY_ENVIRONMENT;
    const classified = classifyRequest(
      {
        method: request.method,
        url: request.url,
        origin: request.headers.get("origin"),
        contentType: request.headers.get("content-type"),
        contentLength: request.headers.get("content-length"),
      },
      { requireHttps: environment !== "local" },
    );
    if (!classified.ok) return refuse(plain(classified.status, classified.reason, classified.headers));
    if (environment !== "local" && environment !== "staging" && environment !== "production") return refuse(plain(503, "unavailable"));
    const config = configFor(env);
    if (!config.ok) return refuse(plain(503, `config:${config.problem satisfies ConfigProblem}`));
    // Staging's whole host is behind Access: the gate runs before anything is answered, and never stands in for a token.
    if (config.value.access !== null) {
      const g = await gate(request, config.value.access, started);
      if (!g.ok) return refuse(plain(403, g.reason));
    }
    // The issuer is checked to be https://<host>/mcp, so this is always a URL.
    const resourceMetadata = metadataUrl(config.value.issuer);
    // Only the Public Scopes of the Motifs this environment binds (D-379): a Scope of a Motif that isn't live is never offered.
    const pub = publicScopes();
    const scopes = pub.ok ? liveScopes(pub.value.join(" "), boundMotifIds(env)) : pub;
    if (resourceMetadata === undefined || !scopes.ok) return refuse(plain(503, "config:metadata"));
    if (classified.route === "metadata-preflight") {
      log.outcome = "preflight";
      return { response: new Response(null, { status: 204, headers: METADATA_PREFLIGHT }) };
    }
    if (classified.route === "metadata") {
      const doc = protectedResourceMetadata({ resource: config.value.issuer, authorizationServer: config.value.authorizationServer, scopes: scopes.value });
      if (doc === undefined) return refuse(plain(503, "config:metadata"));
      log.outcome = "metadata";
      const headers = { ...JSON_HEADERS, ...METADATA_CORS };
      return { response: new Response(request.method === "HEAD" ? null : JSON.stringify(doc), { status: 200, headers }), cacheable: true };
    }
    const keys = await keysFor(env, config.value);
    if (!keys.ok) return refuse(plain(503, keys.reason));
    const body = await readBody(request, MAX_REQUEST_BYTES);
    if (!body.ok) return refuse(body.reason === "too_large" ? plain(413, "too_large") : plain(400, "unreadable"));
    const parsed = parseRpc(body.text);
    if (!parsed.ok) {
      return refuse({ status: 400, headers: {}, rpcError: { code: parsed.reason === "parse_error" ? RPC.parseError : RPC.invalidRequest, message: "Invalid request" }, reason: parsed.reason });
    }
    const message = parsed.message;
    log.method = message.method;
    log.toolSent = message.toolName !== undefined;
    if (headersDisagree(message, request.headers.get("mcp-method"), request.headers.get("mcp-name"))) return refuse(HEADER_MISMATCH, message.id);
    if (options.authority === undefined) return refuse(plain(503, "no_authority"));
    const bearer = bearerToken(request.headers.get("authorization"));
    if (bearer.kind === "absent") return refuse(missingToken(resourceMetadata, scopes.value));
    if (bearer.kind === "malformed") return refuse(refusedToken(resourceMetadata));
    const who = await options.authority.authenticate(request);
    if (!who.ok) {
      // Lockdown is on (FER-0009, D-360): the same 503 as below, so a token holder learns nothing more; only the log line says lockdown.
      // It comes before the per-Grant limit, the registry and every Motif.
      if (who.status === 503 && who.reason === "locked") return { response: respond(plain(503, "unavailable"), undefined), answer: plain(503, "lockdown"), outcome: "lockdown" };
      // Fermata couldn't answer: never a 401 (the token may be fine) and never a pass (D-291).
      if (who.status === 503) return { response: respond(plain(503, "unavailable"), undefined), answer: plain(503, "fermata_unavailable") };
      // One 401 for every refused token (D-290): a held-Scope refusal is told apart in the log line only, never in the answer.
      const refused = refusedToken(resourceMetadata);
      return { response: respond(refused, undefined), answer: who.reason === undefined ? refused : { ...refused, reason: who.reason } };
    }

    // The per-Grant limit (D-327): after Fermata vouched for the Grant, before any Motif or the registry is read.
    const limit = await checkGrantLimit(env, who.grant);
    if ("unavailable" in limit) return { response: respond(plain(503, "unavailable"), undefined), answer: plain(503, "grant_limit"), outcome: "limit_unavailable" };
    if (!limit.allowed) return { ...refuse(tooManyRequests(limit.retryAfterSeconds), message.id), outcome: "limited" };
    // From here the call counts as a use, whatever its answer (D-09).
    used.grant = who.grant;

    const ctx: CallContext = { issuer: config.value.issuer, subject: who.subject, grant: who.grant, token_scopes: who.scopes, request: log.request_id };
    const now = Math.floor(started / 1000);
    let prepared: Prepared = { tools: null, call: null };
    let bindingOf: ReadonlyMap<string, string> = new Map();
    /** What a call's outcome is folded under: the policy and the snapshot version that allowed it. */
    let allowedBy: { policy: HealthPolicy; version: number } | null = null;
    if (message.method === "tools/list" || (message.method === "tools/call" && message.toolName !== undefined)) {
      // This isolate's registry snapshot (CAD-0007): at most one registry read, and only when Counterpoint says one is due.
      const view = await snapshotFor(env, started);
      if (!view.ok) return refuse(plain(503, view.reason));
      bindingOf = view.routing.bindingOf;
      if (message.method === "tools/list") {
        // Listing needs a usable snapshot; the answer says nothing more than Fermata's 503 does.
        if (view.snapshot === null || view.freshness === "Unusable") return { response: respond(plain(503, "unavailable"), undefined), answer: plain(503, "registry_unavailable") };
        const visible = listedTools(view.routing.manifests, view.snapshot.registry, who.scopes);
        if (!visible.ok) return refuse({ ...INTERNAL, reason: `visible:${visible.error.type}` }, message.id);
        prepared = { tools: visible.value, call: null };
      } else if (message.toolName !== undefined) {
        // D-60's one ordered check (CTR-0007, D-392): Lockdown (already answered by Fermata's token check), no snapshot,
        // unknown Tool, Scope, then availability. The same answer in every state for a caller without the Scope.
        const gate = { lockedDown: false, snapshot: view.snapshot ?? undefined, breakers: breakersFor(env) };
        const own = ownAnswer(ctx, message.toolName, now, gate, view.policy, view.routing.manifests);
        const allowed = own ?? view.routing.motifs.checkCall(ctx, message.toolName, now, gate, view.policy);
        if (!allowed.ok && registryUnavailable(allowed.error)) return { response: respond(plain(503, "unavailable"), undefined), answer: plain(503, "registry_unavailable") };
        if (!allowed.ok && allowed.error.type === "MotifUnavailable") {
          // Counterpoint routed the Tool before it refused, so both may be named.
          const routed = view.routing.motifs.route(message.toolName);
          if (routed.ok) log.motif = routed.value.motif;
          log.tool = message.toolName;
          prepared = { tools: null, call: null, unavailable: message.toolName };
        } else if (!allowed.ok) {
          const answer = callRefusal(allowed.error, resourceMetadata);
          return refuse(answer === INTERNAL ? { ...INTERNAL, reason: `claims:${allowed.error.type}` } : answer, message.id);
        } else if (typeof allowed.value === "string") {
          log.motif = OWN_MOTIF;
          log.tool = message.toolName;
          prepared = { tools: null, call: null, own: { tool: message.toolName, text: allowed.value } };
        } else {
          // Counterpoint matched the Tool to a bound Motif, so both may be named now.
          log.motif = allowed.value.motif;
          log.tool = message.toolName;
          // It can't fail for a Tool the check just matched; if it ever did, the cautious answer is a write.
          const routed = view.routing.motifs.route(message.toolName);
          prepared = { tools: null, call: allowed.value, mayWrite: !routed.ok || routed.value.may_write };
          if (view.snapshot !== null) allowedBy = { policy: view.policy, version: view.snapshot.registry.version };
        }
      }
    }

    const signer = keys.signer;
    const notice = { grant: who.grant, keeper: options.authority, waitMs: options.noticeTimeoutMs };
    const holdWith = execution === undefined ? null : { execution, holdMs: options.writeHoldMs, notice };
    const factory = () => {
      // D-367: the name the Owner's MCP client shows, per environment.
      const server = new Server({ name: config.value.serverName, version: "0.0.0" }, { capabilities: { tools: {} }, cacheHints: { "tools/list": TOOLS_LIST_CACHE } });
      server.setRequestHandler("tools/list", async () => ({ tools: mcpTools(prepared.tools ?? []) }));
      server.setRequestHandler("tools/call", async (req) => {
        if (prepared.unavailable !== undefined && req.params.name === prepared.unavailable) {
          log.outcome = "refused";
          log.reason = "motif_unavailable";
          return MOTIF_UNAVAILABLE_RESULT;
        }
        if (prepared.own !== undefined && req.params.name === prepared.own.tool) return { content: [{ type: "text" as const, text: prepared.own.text }] };
        const call = prepared.call;
        // Only the Tool the body named, which Counterpoint already allowed.
        if (call === null || req.params.name !== call.tool) return { content: [{ type: "text" as const, text: "Unknown tool." }], isError: true };
        const binding = bindingOf.get(call.motif);
        if (binding === undefined) return GENERIC_FAILURE;
        // What the Motif learns of the client (CAD-0012): only a 2026-07-28 request's capabilities and a retried call's requestState and inputResponses, read from Cadence's own parse.
        const offer = elicitationOffer(message.body["params"], server.getNegotiatedProtocolVersion());
        const { result, failure } = await callMotif(env, binding, call, req.params.arguments, offer, log, signer, motifTimeoutMs, prepared.mayWrite !== false, holdWith);
        if (failure !== "not_called" && allowedBy !== null) recordCall(env, call.motif, failure, Math.floor(Date.now() / 1000), allowedBy.version, allowedBy.policy);
        return result;
      });
      return server;
    };
    const handler = createMcpHandler(factory, {
      legacy: "stateless",
      maxRequestBodySize: MAX_REQUEST_BYTES,
      onerror: (e) => cadenceLog(env).error(e, { request_id: log.request_id }),
    });
    const response = await handler.fetch(request, { parsedBody: message.body });
    if (log.outcome === null) log.outcome = response.ok ? "ok" : "refused";
    return { response };
  }

  return {
    async fetch(request, env, ctx) {
      const started = Date.now();
      const log = newRequestLog(crypto.randomUUID());
      const used: { grant?: string } = {};
      let response: Response;
      let cacheable = false;
      try {
        const r = await serve(request, env, log, started, used, ctx);
        response = r.response;
        cacheable = r.cacheable === true;
        if (r.answer !== undefined) {
          log.outcome = r.outcome ?? "refused";
          log.reason = r.answer.reason;
        }
      } catch (e) {
        log.outcome = "internal";
        log.reason = "exception";
        log.error = e;
        response = respond(INTERNAL, null);
      }
      log.status = response.status;
      log.duration_ms = Date.now() - started;
      writeRequestLog(env, log);
      // The answer is fixed; the report runs after it and can't change it. Its failure names no Grant.
      const authority = options.authority;
      if (used.grant !== undefined && authority !== undefined && ctx !== undefined && reportDue(reported, used.grant, nowSeconds())) {
        ctx.waitUntil(authority.recordUse(used.grant).catch(() => logCadence(cadenceLog(env), "last_used_failed")));
      }
      return withSecurityHeaders(response, cacheable);
    },
  };
}
