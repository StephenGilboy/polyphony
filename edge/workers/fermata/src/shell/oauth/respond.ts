// Fermata's own answers: fixed text, never anything a client sent
// (security: open redirect, Client labels).
import { type AuthRequest, authorizationErrorRedirect } from "@cloudflare/workers-oauth-provider";
const TEXT = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

/** An authorization Fermata refuses before it can redirect: rendered here, never redirected. */
export function refusedLocally(): Response {
  return new Response("This authorization request can't be completed.\n", { status: 400, headers: TEXT });
}

/** A step Fermata couldn't take for now (its store failed). */
export function unavailableNow(): Response {
  return new Response("Fermata can't complete this right now. Try again later.\n", { status: 503, headers: TEXT });
}

/** A redirect back to a client the library validated. */
export function redirectTo(location: string): Response {
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
}

/** How long a client should wait before it repeats a token request a store failed. */
export const TRY_AGAIN_SECONDS = 5;

/**
 * A token request Fermata can't answer for now (FU-944): OAuth's own
 * `temporarily_unavailable`, so a client keeps its refresh token and tries
 * again. An error a client doesn't know can start a new sign-in, and so can
 * one it isn't allowed to read: a client in a web page gets the origin
 * headers the library's own answers carry (FU-978).
 */
export function tryAgain(request: Request): Response {
  const origin = request.headers.get("origin");
  const cors: Record<string, string> = origin ? { "access-control-allow-origin": origin, "access-control-expose-headers": "Retry-After", vary: "Origin" } : {};
  return new Response('{"error":"temporarily_unavailable","error_description":"Try again later"}', { status: 503, headers: { ...JSON_HEADERS, "retry-after": String(TRY_AGAIN_SECONDS), ...cors } });
}

export function jsonError(error: string, status: number): Response {
  return new Response(JSON.stringify({ error }), { status, headers: JSON_HEADERS });
}

/** Sends the person back to the app with a refusal. */
export const back = (ar: AuthRequest, code: "access_denied" | "invalid_scope" | "invalid_request") =>
  redirectTo(authorizationErrorRedirect({ redirectUri: ar.redirectUri, state: ar.state, ...(ar.issuer === undefined ? {} : { issuer: ar.issuer }) }, code));
