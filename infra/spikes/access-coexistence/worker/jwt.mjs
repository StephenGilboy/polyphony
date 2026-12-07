// Verifies Access's Cf-Access-Jwt-Assertion (INFRA-0005 probe): RS256 with a
// key from the team domain's certs, iss = the team domain, aud contains the
// application's audience tag, and exp/nbf. Returns what the probe records,
// never the token or a claim value other than its kind.

const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const json = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));

/**
 * token: the header's value or null. opts: { teamDomain, aud, jwks, now }
 * where jwks() resolves to { keys: [...] } (the team's certs).
 * Returns { present, verified, reason, kind, commonName } (commonName is
 * returned to the caller for comparison only; the recorder never logs it).
 */
export async function verifyAccessJwt(token, { teamDomain, aud, jwks, now = Date.now() }) {
  if (!token) return { present: false, verified: false, reason: "absent", kind: null, commonName: null };
  const fail = (reason) => ({ present: true, verified: false, reason, kind: null, commonName: null });
  const parts = token.split(".");
  if (parts.length !== 3) return fail("malformed");
  let header, claims;
  try { header = json(parts[0]); claims = json(parts[1]); } catch { return fail("malformed"); }
  if (header.alg !== "RS256") return fail("alg");
  let keys;
  try { keys = (await jwks()).keys ?? []; } catch { return fail("certs unreadable"); }
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return fail("unknown key");
  let ok = false;
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch { return fail("signature"); }
  if (!ok) return fail("signature");
  if (claims.iss !== teamDomain) return fail("issuer");
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud || !auds.includes(aud)) return fail("audience");
  const t = Math.floor(now / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= t) return fail("expired");
  if (typeof claims.nbf === "number" && claims.nbf > t + 60) return fail("not yet valid");
  // A service token's JWT carries common_name (its client id) and no email.
  const kind = claims.common_name && !claims.email ? "service_token" : "identity";
  return { present: true, verified: true, reason: "ok", kind, commonName: kind === "service_token" ? String(claims.common_name) : null };
}
