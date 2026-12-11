// The Bearer challenges Cadence sends (CAD-0003, RFC 6750 §3, the MCP
// authorization spec). Pure. A request with no token learns where the
// metadata is and which Scopes basic use needs; a request whose token is
// refused, for any reason, gets one challenge that never says which reason
// (never-valid, expired, revoked and another audience's token answer alike).

/** The challenge for a request that presented no token: no error code (RFC 6750 §3.1). */
export function missingTokenChallenge(metadataUrl: string, scopes: readonly string[]): string {
  const scope = scopes.length > 0 ? `, scope="${scopes.join(" ")}"` : "";
  return `Bearer resource_metadata="${metadataUrl}"${scope}`;
}

/** The challenge for a request whose token was refused, whatever the reason. */
export function refusedTokenChallenge(metadataUrl: string): string {
  return `Bearer error="invalid_token", resource_metadata="${metadataUrl}"`;
}

/** The challenge for a Public Scope the token lacks (403). */
export function insufficientScopeChallenge(metadataUrl: string, scope: string): string {
  return `Bearer error="insufficient_scope", scope="${scope}", resource_metadata="${metadataUrl}"`;
}
