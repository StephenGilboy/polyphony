// The bearer token in a request (CAD-0003, RFC 6750 §2.1, the MCP
// authorization spec). Pure. Only the Authorization header is read (never a
// cookie, never the query, which is refused earlier). Exactly `Bearer`, one
// space, then an RFC 6750 b64token of at most MAX_BEARER_CHARS. The runtime
// joins two Authorization headers with ", ", which no b64token holds, so a
// doubled header is malformed, never one of its halves.

/** The longest token Cadence passes on (Fermata refuses anything longer itself). */
export const MAX_BEARER_CHARS = 512;

export type Bearer = { readonly kind: "absent" } | { readonly kind: "malformed" } | { readonly kind: "token"; readonly token: string };

const B64TOKEN = /^[A-Za-z0-9\-._~+/:]+=*$/;

export function bearerToken(authorization: string | null): Bearer {
  if (authorization === null) return { kind: "absent" };
  const m = /^([A-Za-z]+) (.*)$/s.exec(authorization);
  if (m === null || m[1]?.toLowerCase() !== "bearer") return { kind: "malformed" };
  const token = m[2] ?? "";
  if (token.length === 0 || token.length > MAX_BEARER_CHARS || !B64TOKEN.test(token)) return { kind: "malformed" };
  return { kind: "token", token };
}
