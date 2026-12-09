// What Cadence answers before any IO (CAD-0002; D-44, the MCP 2026-07-28
// Streamable HTTP transport): the path, the scheme, the method, the
// Origin, a token in the query, the content type and the declared size.
// Pure.
import { MAX_REQUEST_BYTES } from "./limits.ts";

/** The parts of a request this looks at. */
export type RequestFacts = {
  readonly method: string;
  readonly url: string;
  readonly origin: string | null;
  readonly contentType: string | null;
  readonly contentLength: string | null;
};

export type Refusal = {
  readonly ok: false;
  readonly status: 400 | 403 | 404 | 405 | 413 | 415;
  /** A fixed word for the log and the body; never input. */
  readonly reason: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type Classified = { readonly ok: true } | Refusal;

const refuse = (status: Refusal["status"], reason: string, headers: Record<string, string> = {}): Refusal => ({ ok: false, status, reason, headers });

/** The one path Cadence serves: exactly /mcp, no trailing slash, no case or encoding variant (D-44). */
export const MCP_PATH = "/mcp";

/**
 * Whether Cadence takes a request any further, judged in this order:
 * 1. the path, exactly /mcp (404 otherwise: /mcpx, /mcp/, /MCP, /mcp%2Fx);
 * 2. the scheme: plain http gets an error, never a redirect, outside local;
 * 3. the method: POST only (405, `Allow: POST`; GET and DELETE are the
 *    2025-era stream and session calls a stateless server doesn't serve;
 *    OPTIONS gets no CORS answer, since no browser origin is served);
 * 4. a token in the query string (`access_token`, any case): 400, and the
 *    query is never read for anything else;
 * 5. an Origin header that isn't this host's own origin: 403;
 * 6. the content type: application/json only (415);
 * 7. a declared length over MAX_REQUEST_BYTES (413) or not a length (400).
 */
export function classifyRequest(r: RequestFacts, options: { readonly requireHttps: boolean }): Classified {
  let url: URL;
  try {
    url = new URL(r.url);
  } catch {
    return refuse(400, "bad_url");
  }
  if (url.pathname !== MCP_PATH) return refuse(404, "not_found");
  if (options.requireHttps && url.protocol !== "https:") return refuse(400, "https_required");
  if (r.method !== "POST") return refuse(405, "method_not_allowed", { allow: "POST" });
  for (const name of url.searchParams.keys()) {
    if (name.toLowerCase() === "access_token") return refuse(400, "token_in_query");
  }
  if (r.origin !== null && r.origin !== url.origin) return refuse(403, "origin");
  const type = (r.contentType ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return refuse(415, "content_type");
  if (r.contentLength !== null) {
    if (!/^[0-9]{1,15}$/.test(r.contentLength)) return refuse(400, "content_length");
    if (Number(r.contentLength) > MAX_REQUEST_BYTES) return refuse(413, "too_large");
  }
  return { ok: true };
}
