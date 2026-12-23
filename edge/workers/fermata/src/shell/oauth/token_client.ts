// The client a token request names, read as the library reads it before it
// authenticates the client (FU-944): Basic auth's user; else the form's
// client_id; else, for a signed assertion sent without one, its issuer.
// A name only: whether the client is who it says is the library's to check.

/** The `iss` a client assertion (a JWT) claims, unverified, or null. */
function issuerOf(assertion: string): string | null {
  const parts = assertion.split(".");
  const claims = parts[1];
  if (parts.length !== 3 || claims === undefined) return null;
  try {
    const bytes = Uint8Array.from(atob(claims.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const iss = (JSON.parse(new TextDecoder().decode(bytes)) as { iss?: unknown } | null)?.iss;
    return typeof iss === "string" && iss !== "" ? iss : null;
  } catch {
    return null;
  }
}

/** The client a token request names, or null when it names none that can be read. */
export function clientOf(request: Request, body: FormData): string | null {
  const auth = request.headers.get("authorization") ?? "";
  if (/^Basic(?:[ \t]|$)/i.test(auth)) {
    try {
      const credentials = atob(auth.slice("Basic".length).replace(/[ \t]/g, ""));
      const end = credentials.indexOf(":");
      return end === -1 ? null : decodeURIComponent(credentials.slice(0, end).replace(/\+/g, " "));
    } catch {
      return null;
    }
  }
  // The library skips an empty value, so an empty client_id counts as none.
  const sent = (name: string) => body.getAll(name).find((v): v is string => typeof v === "string" && v !== "") ?? null;
  const assertion = sent("client_assertion");
  return sent("client_id") ?? (assertion === null ? null : issuerOf(assertion));
}
