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
import { clientOf } from "./token_client.ts";

type KvLike = { get(key: string, opts: { type: "json" }): Promise<unknown> };

/** The request's body, read from a clone up to MAX_TOKEN_REQUEST_BYTES; "too_large" past it (declared or streamed). */
async function boundedBody(request: Request): Promise<Uint8Array<ArrayBuffer> | "too_large" | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && !(Number(declared) <= MAX_TOKEN_REQUEST_BYTES)) return "too_large";
  if (request.body === null) return new Uint8Array();
  const reader = request.clone().body?.getReader();
  if (reader === undefined) return new Uint8Array();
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
  return all;
}

/**
 * The request's fields, or null when the library would read none. They come from the runtime's own form parser over
 * the same bytes and content type the library gives it (FU-944), so both see the same names and values: another
 * parser may take a field's name, or the bytes before the first one, differently.
 */
async function form(request: Request, body: Uint8Array<ArrayBuffer> | null): Promise<FormData | null> {
  const type = request.headers.get("content-type") ?? "";
  if (body === null || !/^\s*application\/x-www-form-urlencoded\s*(?:;|$)/i.test(type)) return null;
  try {
    return await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    return null;
  }
}

/** A field sent exactly once, or null: the library refuses a request that repeats one of these. */
function only(body: FormData | null, name: string): string | null {
  const values = body?.getAll(name) ?? [];
  return values.length === 1 && typeof values[0] === "string" ? values[0] : null;
}

const TOO_LARGE = '{"error":"invalid_request","error_description":"The request is too large."}';

async function sha256hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Whether a revocation holds its Grant's current or previous refresh token, for the Grant's own client. */
async function revocationProof(env: Env, token: string, clientId: string | null): Promise<boolean> {
  const named = grantNamed(token);
  if (named === null || clientId === null) return false;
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
async function spentGrace(request: Request, log: FermataLog, db: D1Database, revoke: (grantId: string, subjectId: string) => Promise<void>, a: { refreshToken: string; clientId: string | null; before: GrantRecord | null }): Promise<Response | null> {
  const named = grantNamed(a.refreshToken);
  if (named === null || a.before === null || a.before.ids.previous === null) return null;
  const presented = await sha256hex(a.refreshToken);
  if (presented !== a.before.ids.previous) return null;
  const hit = await refreshTokenRetired(db, named.grantId, presented);
  if (!hit.ok) {
    logFermata(log, "refresh_reuse_check_failed");
    return tryAgain(request);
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
  const db = env["DB"] as D1Database;
  // What this refresh replaces, once the Grant's record has said so. The library asks for it to be recorded when it
  // has checked the client and the token and is about to rotate: a request it refuses spends nothing, and a token
  // whose place in the record isn't known, or a Grant other than the one read here, rotates nothing.
  let replaced: { readonly grantId: string; readonly retired: Retired } | null = null;
  const server = buildServer(
    f,
    (e) => {
      reasons.push(e.internal?.reason);
      logOAuthError(f.log, e);
    },
    async (grantId) => replaced !== null && replaced.grantId === grantId && (await retire(f.log, db, replaced.grantId, replaced.retired.first)),
  );
  if (server === null) return new Response('{"error":"unavailable"}', { status: 503, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const bytes = await boundedBody(request);
  if (bytes === "too_large") return new Response(TOO_LARGE, { status: 413, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const body = await form(request, bytes);
  const grantType = only(body, "grant_type");
  const clientId = body === null ? null : clientOf(request, body);
  // A revocation, as the library knows one: a token, and no grant type or an empty one.
  const revoked = grantType === null || grantType === "" ? only(body, "token") : null;
  const proof = revoked !== null && (await revocationProof(env, revoked, clientId));
  const refreshToken = grantType === "refresh_token" ? only(body, "refresh_token") : null;
  const refreshNamed = grantNamed(refreshToken);
  const before = refreshNamed === null ? null : await grantRecord(env, refreshNamed.subjectId, refreshNamed.grantId);
  if (before === "failed") {
    logFermata(f.log, "refresh_grant_read_failed");
    return tryAgain(request);
  }
  const revokeGrant = (grantId: string, subjectId: string) => server.getOAuthApi(env).revokeGrant(grantId, subjectId);
  if (refreshToken !== null) {
    const refused = await spentGrace(request, f.log, db, revokeGrant, { refreshToken, clientId, before });
    if (refused !== null) return refused;
    if (refreshNamed !== null && before !== null) {
      const retired = retiredByRefresh(before.ids, await sha256hex(refreshToken));
      if (retired !== null) replaced = { grantId: refreshNamed.grantId, retired };
    }
  }

  let response: Response;
  try {
    response = await server.fetch(request, env, ctx);
  } catch {
    // A store the library reads or writes failed. A refresh token it had already rotated is good for one more try.
    logFermata(f.log, "token_request_failed");
    return tryAgain(request);
  }

  if (grantType === "authorization_code") {
    const named = grantNamed(only(body, "code"));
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
    else if (replaced === null || !(await retire(f.log, db, replaced.grantId, replaced.retired.last))) return tryAgain(request);
  }
  if (proof && response.status === 200) {
    const named = grantNamed(revoked);
    if (named !== null) await writeEnd(f.log, db, named.grantId, "refresh_revoked");
  }
  return response;
}
