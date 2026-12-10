// Cadence's protected resource metadata (CAD-0003, RFC 9728, D-290). Pure.
// The document names this environment's MCP URL as the resource and this
// environment's Fermata issuer as its only authorization server; both come
// from config (D-104). It carries the Public scope set only (never a Private
// scope, never offline_access) and no resource_name: RFC 9728 recommends
// one, but it is Owner-facing text, so it waits for config (FU-551).

/** The metadata's path for Cadence's resource, `/mcp`: RFC 9728's path-suffixed well-known URI. */
export const METADATA_PATH = "/.well-known/oauth-protected-resource/mcp";

export type ProtectedResourceMetadata = {
  readonly resource: string;
  readonly authorization_servers: readonly [string];
  readonly scopes_supported: readonly string[];
  readonly bearer_methods_supported: readonly ["header"];
};

/** An https:// URL with no userinfo, port, query or fragment, or undefined. */
function httpsUrl(text: string): URL | undefined {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.port !== "" || u.search !== "" || u.hash !== "") return undefined;
  if (u.href !== text && u.href !== `${text}/`) return undefined;
  return u;
}

/** Where a resource's metadata lives: its origin, the well-known prefix, then its path. */
export function metadataUrl(resource: string): string | undefined {
  const u = httpsUrl(resource);
  if (u === undefined || u.pathname !== "/mcp") return undefined;
  return `${u.origin}/.well-known/oauth-protected-resource${u.pathname}`;
}

/** The document, or undefined when a URL isn't https:// or a scope isn't a Scope name. */
export function protectedResourceMetadata(r: { readonly resource: string; readonly authorizationServer: string; readonly scopes: readonly string[] }): ProtectedResourceMetadata | undefined {
  if (metadataUrl(r.resource) === undefined || httpsUrl(r.authorizationServer) === undefined) return undefined;
  if (r.scopes.some((s) => !/^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/.test(s))) return undefined;
  return Object.freeze({
    resource: r.resource,
    authorization_servers: Object.freeze([r.authorizationServer]) as readonly [string],
    scopes_supported: Object.freeze([...r.scopes]),
    bearer_methods_supported: Object.freeze(["header"]) as readonly ["header"],
  });
}
