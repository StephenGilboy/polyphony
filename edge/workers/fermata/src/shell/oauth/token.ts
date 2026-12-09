// /oauth/token (FER-0004): the library answers every token request and
// RFC 7009 revocation; Fermata reads what the request proves before the
// library acts, and afterwards writes the end entry that proof allows
// (drift 8). The library's response goes back unchanged.
import { grantNamed } from "../../domain/oauth/index.ts";
import type { Fermata } from "../startup.ts";
import type { D1Database } from "../storage/index.ts";
import { writeEnd } from "./ends.ts";
import { logOAuthError } from "./log.ts";
import { buildServer, type Env } from "./server.ts";

type KvLike = { get(key: string, opts: { type: "json" }): Promise<unknown> };

async function form(request: Request): Promise<URLSearchParams | null> {
  if (!/^application\/x-www-form-urlencoded/i.test(request.headers.get("content-type") ?? "")) return null;
  try {
    return new URLSearchParams(await request.clone().text());
  } catch {
    return null;
  }
}

/** The client a token request names: Basic auth's user, else the form's client_id. */
function clientOf(request: Request, body: URLSearchParams): string | null {
  const auth = request.headers.get("authorization");
  if (auth !== null && /^Basic /i.test(auth)) {
    try {
      const user = atob(auth.slice(6)).split(":")[0];
      return user === undefined ? null : decodeURIComponent(user);
    } catch {
      return null;
    }
  }
  return body.get("client_id");
}

async function sha256hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Whether a revocation holds its Grant's current or previous refresh token, for the Grant's own client. */
async function revocationProof(env: Env, body: URLSearchParams, clientId: string | null): Promise<boolean> {
  const token = body.get("token");
  const named = grantNamed(token);
  if (token === null || named === null || clientId === null) return false;
  try {
    const rec = (await (env["OAUTH_KV"] as KvLike).get(`grant:${named.subjectId}:${named.grantId}`, { type: "json" })) as Record<string, unknown> | null;
    if (rec === null || typeof rec !== "object" || rec["clientId"] !== clientId) return false;
    const id = await sha256hex(token);
    return id === rec["refreshTokenId"] || id === rec["previousRefreshTokenId"];
  } catch {
    return false;
  }
}

export async function token(request: Request, env: Env, ctx: ExecutionContext, f: Fermata): Promise<Response> {
  const reasons: string[] = [];
  const server = buildServer(f, (e) => {
    reasons.push(e.internal?.reason);
    logOAuthError(e);
  });
  if (server === null) return new Response('{"error":"unavailable"}', { status: 503, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const body = await form(request);
  const db = env["DB"] as D1Database;
  const grantType = body?.get("grant_type") ?? null;
  const revocation = body !== null && grantType === null && body.get("token") !== null;
  const proof = revocation && body !== null ? await revocationProof(env, body, clientOf(request, body)) : false;

  const response = await server.fetch(request, env, ctx);

  if (body !== null && grantType === "authorization_code") {
    const named = grantNamed(body.get("code"));
    if (named !== null && reasons.includes("code_replayed")) await writeEnd(db, named.grantId, "code_replayed");
    if (named !== null && reasons.includes("client_mismatch")) {
      // A genuine code (its hash matched) presented by another client: the code is out, so its Grant goes.
      try {
        await server.getOAuthApi(env).revokeGrant(named.grantId, named.subjectId);
        await writeEnd(db, named.grantId, "client_mismatch");
      } catch {
        // The library's refusal stands; the Grant is ended by the end entry or not at all.
      }
    }
  }
  if (revocation && proof && response.status === 200) {
    const named = grantNamed(body?.get("token"));
    if (named !== null) await writeEnd(db, named.grantId, "refresh_revoked");
  }
  return response;
}
