// Fermata's own answers: fixed text, never anything a client sent
// (security: open redirect, Client labels).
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

export function jsonError(error: string, status: number): Response {
  return new Response(JSON.stringify({ error }), { status, headers: JSON_HEADERS });
}
