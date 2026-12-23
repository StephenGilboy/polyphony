// /oauth/token (FER-0004): the library answers every token request and
// RFC 7009 revocation; Fermata reads what the request proves before the
// library acts, and afterwards writes the end entry that proof allows
// (drift 8). The library's response goes back unchanged. A refresh token a
// rotation retired that comes back ends its Grant (FU-725, D-357). A store
// that fails anywhere in a refresh answers try again, and no token goes out
// (FU-944).
import { MAX_TOKEN_REQUEST_BYTES, type RefreshIds, type Retired, grantNamed, retiredByRefresh } from "../../domain/oauth/index.ts";
import type { Fermata } from "../startup.ts";
import { type D1Database, refreshTokenRetired, retireRefreshToken } from "../storage/index.ts";
import { writeEnd } from "./ends.ts";
import { type FermataLog, logFermata, logOAuthError } from "./log.ts";
import { tryAgain } from "./respond.ts";
import { buildServer, type Env } from "./server.ts";

type KvLike = { get(key: string, opts: { type: "json" }): Promise<unknown> };

/** The request's body, read from a clone up to MAX_TOKEN_REQUEST_BYTES; "too_large" past it (declared or streamed). */
async function boundedText(request: Request): Promise<string | "too_large" | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && !(Number(declared) <= MAX_TOKEN_REQUEST_BYTES)) return "too_large";
  if (request.body === null) return "";
  const reader = request.clone().body?.getReader();
  if (reader === undefined) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_TOKEN_REQUEST_BYTES) {
        await reader.cancel().catch(() => undefined);
        return "too_large";
      }
      parts.push(value);
    }
  } catch {
    return null;
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder().decode(all);
}

function form(request: Request, text: string | null): URLSearchParams | null {
  if (text === null || !/^application\/x-www-form-urlencoded/i.test(request.headers.get("content-type") ?? "")) return null;
  try {
    return new URLSearchParams(text);
  } catch {
    return null;
  }
}

const TOO_LARGE = '{"error":"invalid_request","error_description":"The request is too large."}';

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

type GrantRecord = { readonly clientId: unknown; readonly ids: RefreshIds };

/** The Grant record a refresh request's token names, read before the library acts: null when there is none, "failed" when it can't be read. */
async function grantRecord(env: Env, subjectId: string, grantId: string): Promise<GrantRecord | null | "failed"> {
  try {
    const rec = (await (env["OAUTH_KV"] as KvLike).get(`grant:${subjectId}:${grantId}`, { type: "json" })) as Record<string, unknown> | null;
    if (rec === null || typeof rec !== "object") return null;
    const id = (v: unknown) => (typeof v === "string" ? v : null);
    return { clientId: rec["clientId"], ids: { current: id(rec["refreshTokenId"]), previous: id(rec["previousRefreshTokenId"]) } };
  } catch {
    return "failed";
  }
}

/**
 * Records ids as retired from a Grant; false when one can't be shown to be
 * recorded. A write whose answer is lost may have been made, so a failed one
 * is looked up, never sent again (D-245).
 */
async function retire(log: FermataLog, db: D1Database, grantId: string, ids: readonly string[]): Promise<boolean> {
  for (const id of ids) {
    if ((await retireRefreshToken(db, grantId, id)).ok) continue;
    logFermata(log, "refresh_retire_failed");
    const found = await refreshTokenRetired(db, grantId, id);
    if (!found.ok || !found.value) return false;
  }
  return true;
}

/**
 * A refresh the library refused (FU-725, D-357). After its refresh_token_mismatch: a token
 * retired from this Grant, presented by the Grant's own client, is reuse, so
 * the Grant's end entry is written first (D-255), then the library revokes it. A forged token, another
 * client's request or a failed read proves nothing and ends nothing.
 */
async function afterRefused(log: FermataLog, db: D1Database, revoke: (grantId: string, subjectId: string) => Promise<void>, a: { refreshToken: string; clientId: string | null; before: GrantRecord | null; reasons: readonly (string | undefined)[] }): Promise<void> {
  const named = grantNamed(a.refreshToken);
  if (named === null || a.before === null) return;
  if (!a.reasons.includes("refresh_token_mismatch") || a.clientId === null || a.before.clientId !== a.clientId) return;
  const presented = await sha256hex(a.refreshToken);
  const hit = await refreshTokenRetired(db, named.grantId, presented);
  if (!hit.ok) {
    logFermata(log, "refresh_reuse_check_failed");
    return;
  }
  if (!hit.value) return;
  await endReused(log, db, revoke, named);
}

/**
 * Before the library acts (FU-734): the previous refresh token is the one
 * the library would still accept after it was spent, so a retired one is
 * refused here. From the Grant's own client it is reuse and ends the Grant;
 * from another client it ends nothing (D-255). A read that fails refuses
 * for now and issues nothing. Null lets the library answer.
 */
async function spentGrace(log: FermataLog, db: D1Database, revoke: (grantId: string, subjectId: string) => Promise<void>, a: { refreshToken: string; clientId: string | null; before: GrantRecord | null }): Promise<Response | null> {
  const named = grantNamed(a.refreshToken);
  if (named === null || a.before === null || a.before.ids.previous === null) return null;
  const presented = await sha256hex(a.refreshToken);
  if (presented !== a.before.ids.previous) return null;
  const hit = await refreshTokenRetired(db, named.grantId, presented);
  if (!hit.ok) {
    logFermata(log, "refresh_reuse_check_failed");
    return tryAgain();
  }
  if (!hit.value) return null;
  if (a.clientId !== null && a.before.clientId === a.clientId) await endReused(log, db, revoke, named);
  return new Response('{"error":"invalid_grant","error_description":"Invalid refresh token"}', { status: 400, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

/** Reuse proven: the end entry first (D-255), then the library's record. */
async function endReused(log: FermataLog, db: D1Database, revoke: (grantId: string, subjectId: string) => Promise<void>, named: { readonly grantId: string; readonly subjectId: string }): Promise<void> {
  logFermata(log, "refresh_reused");
  // The end entry first: it is what makes the TokenAuthority refuse, whatever the library's KV still holds (D-255).
  // If it can't be written, nothing is revoked: the next presentation of the retired token tries again.
  if (!(await writeEnd(log, db, named.grantId, "refresh_reused"))) return;
  try {
    await revoke(named.grantId, named.subjectId);
  } catch {
    // The Grant is ended for Cadence already; its record stays until a retry or its expiry.
    logFermata(log, "refresh_reuse_revoke_failed");
  }
}

export async function token(request: Request, env: Env, ctx: ExecutionContext, f: Fermata): Promise<Response> {
  const reasons: string[] = [];
  const server = buildServer(f, (e) => {
    reasons.push(e.internal?.reason);
    logOAuthError(f.log, e);
  });
  if (server === null) return new Response('{"error":"unavailable"}', { status: 503, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const text = await boundedText(request);
  if (text === "too_large") return new Response(TOO_LARGE, { status: 413, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const body = form(request, text);
  const db = env["DB"] as D1Database;
  const grantType = body?.get("grant_type") ?? null;
  const revocation = body !== null && grantType === null && body.get("token") !== null;
  const proof = revocation && body !== null ? await revocationProof(env, body, clientOf(request, body)) : false;
  const refreshToken = body !== null && grantType === "refresh_token" ? body.get("refresh_token") : null;
  const refreshNamed = grantNamed(refreshToken);
  const before = refreshNamed === null ? null : await grantRecord(env, refreshNamed.subjectId, refreshNamed.grantId);
  if (before === "failed") {
    logFermata(f.log, "refresh_grant_read_failed");
    return tryAgain();
  }
  const clientId = refreshToken !== null && body !== null ? clientOf(request, body) : null;
  const revokeGrant = (grantId: string, subjectId: string) => server.getOAuthApi(env).revokeGrant(grantId, subjectId);
  let retired: Retired | null = null;
  if (refreshToken !== null) {
    const refused = await spentGrace(f.log, db, revokeGrant, { refreshToken, clientId, before });
    if (refused !== null) return refused;
    // Only the Grant's own client retires anything: another's request, which the library refuses, spends no token.
    if (refreshNamed !== null && before !== null && clientId !== null && before.clientId === clientId) {
      retired = retiredByRefresh(before.ids, await sha256hex(refreshToken));
      if (retired !== null && !(await retire(f.log, db, refreshNamed.grantId, retired.first))) return tryAgain();
    }
  }

  let response: Response;
  try {
    response = await server.fetch(request, env, ctx);
  } catch {
    // A store the library reads or writes failed. A refresh token it had already rotated is good for one more try.
    logFermata(f.log, "token_request_failed");
    return tryAgain();
  }

  if (body !== null && grantType === "authorization_code") {
    const named = grantNamed(body.get("code"));
    if (named !== null && reasons.includes("code_replayed")) await writeEnd(f.log, db, named.grantId, "code_replayed");
    if (named !== null && reasons.includes("client_mismatch")) {
      // A genuine code (its hash matched) presented by another client: the code is out, so its Grant goes.
      try {
        await server.getOAuthApi(env).revokeGrant(named.grantId, named.subjectId);
        await writeEnd(f.log, db, named.grantId, "client_mismatch");
      } catch {
        // The library's refusal stands; the Grant is ended by the end entry or not at all.
      }
    }
  }
  if (refreshToken !== null) {
    if (response.status !== 200) await afterRefused(f.log, db, revokeGrant, { refreshToken, clientId, before, reasons });
    // New tokens go out only once what they replace is recorded as spent.
    else if (refreshNamed === null || retired === null || !(await retire(f.log, db, refreshNamed.grantId, retired.last))) return tryAgain();
  }
  if (revocation && proof && response.status === 200) {
    const named = grantNamed(body?.get("token"));
    if (named !== null) await writeEnd(f.log, db, named.grantId, "refresh_revoked");
  }
  return response;
}
