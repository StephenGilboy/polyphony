// Test-only Cloudflare Access assertions (CAD-0002): an RS256 team key made
// at run time (no key material is committed), its JWK Set as Access's
// /cdn-cgi/access/certs serves it, and a builder for assertions, good and
// forged (another key, expired, wrong audience or issuer, `alg` tricks).
// Importable only from test files: edge/.oxlintrc.json refuses the testkit
// in any src/, and assertNoTestMaterial() finds TESTKIT_MARKER in a bundle.
import { TESTKIT_MARKER } from "./claims.ts";

/** The synthetic Access team (issuer) and application audience tag. */
export const TEST_ACCESS_TEAM = "https://polyphony-testkit.cloudflareaccess.example.test";
export const TEST_ACCESS_AUD = `${TESTKIT_MARKER}-access-aud`;
export const TEST_ACCESS_CLIENT_ID = "testkit-synthetic-client.access";

const RS256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
const encoder = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function segment(value: unknown): string {
  return b64url(encoder.encode(JSON.stringify(value)));
}

/** A team key: its kid, its JWK Set text, and a signer. */
export type AccessTestKey = {
  readonly kid: string;
  /** `{"keys":[{kid,kty,alg,use,n,e}]}`, as the team's certs serve it. */
  readonly jwksJson: string;
  /** The public JWK alone, to build a set of several keys. */
  readonly publicJwk: Readonly<Record<string, string | undefined>>;
  sign(signingInput: string): Promise<Uint8Array>;
};

/** A fresh 2048-bit RS256 key under `kid`. */
export async function accessTestKey(kid = "testkit-access-1"): Promise<AccessTestKey> {
  return importAccessTestKey(await accessTestKeyText(kid));
}

/**
 * A fresh key as text, private half included, for a vitest.config.ts that
 * makes one key per run: it serves the public half as the team's certs
 * (accessCertsOutboundFor) and hands this text to the tests as a binding
 * (importAccessTestKey). Never written to a file.
 */
export async function accessTestKeyText(kid = "testkit-access-1"): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ ...RS256, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"])) as { privateKey: CryptoKey; publicKey: CryptoKey };
  return JSON.stringify({ ...(await crypto.subtle.exportKey("jwk", pair.privateKey)), kid });
}

/** The key an accessTestKeyText holds. */
export async function importAccessTestKey(text: string): Promise<AccessTestKey> {
  const { kid, ...jwk } = JSON.parse(text) as Record<string, string> & { kid: string };
  const privateKey = await crypto.subtle.importKey("jwk", jwk, RS256, false, ["sign"]);
  const publicJwk = { kid, kty: "RSA", alg: "RS256", use: "sig", n: jwk.n, e: jwk.e };
  return {
    kid,
    publicJwk,
    jwksJson: JSON.stringify({ keys: [publicJwk], public_cert: { kid, cert: "synthetic" } }),
    sign: async (input) => new Uint8Array(await crypto.subtle.sign(RS256, privateKey, encoder.encode(input))),
  };
}

/** Claims Access puts in a service token's assertion, valid at `now` for five minutes. */
export function serviceTokenClaims(now: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    aud: [TEST_ACCESS_AUD],
    iss: TEST_ACCESS_TEAM,
    exp: now + 300,
    iat: now,
    nbf: now,
    common_name: TEST_ACCESS_CLIENT_ID,
    sub: "",
    type: "app",
    ...overrides,
  };
}

/**
 * An assertion over `claims` signed by `key`. `header` overrides the
 * header (`alg` tricks); `signWith` signs with another key than the one the
 * header's kid names (a forgery); `signature` replaces the signature.
 */
export async function accessAssertion(
  key: AccessTestKey,
  claims: Record<string, unknown>,
  options: { header?: Record<string, unknown>; signWith?: AccessTestKey; signature?: Uint8Array } = {},
): Promise<string> {
  const input = `${segment({ alg: "RS256", kid: key.kid, typ: "JWT", ...options.header })}.${segment(claims)}`;
  const signature = options.signature ?? (await (options.signWith ?? key).sign(input));
  return `${input}.${b64url(signature)}`;
}

/**
 * The team's certs endpoint as Miniflare's outboundService (FU-561), so a
 * test can call a Worker's real fetchTeamCerts in workerd, offline. The
 * synthetic team answers 200 with ACCESS_CERTS_BODY; a team on
 * REDIRECTING_ACCESS_TEAM answers 302 to the synthetic team's certs (a
 * fetch that follows it would get them); any other URL answers 503.
 */
export const ACCESS_CERTS_BODY = JSON.stringify({ keys: [], public_cert: { kid: "testkit-outbound", cert: "synthetic" } });
export const REDIRECTING_ACCESS_TEAM = "https://polyphony-testkit-redirect.cloudflareaccess.example.test";
export function accessCertsOutbound(request: Request): Response {
  return certsAnswer(request, ACCESS_CERTS_BODY);
}

/** accessCertsOutbound, but the synthetic team serves `jwksJson`, so assertions a test signs with that key pass a Worker's real gate. */
export function accessCertsOutboundFor(jwksJson: string): (request: Request) => Response {
  return (request) => certsAnswer(request, jwksJson);
}

function certsAnswer(request: Request, certs: string): Response {
  const url = new URL(request.url);
  if (url.pathname === "/cdn-cgi/access/certs" && url.origin === TEST_ACCESS_TEAM) {
    return new Response(certs, { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.pathname === "/cdn-cgi/access/certs" && url.origin === REDIRECTING_ACCESS_TEAM) {
    return new Response(null, { status: 302, headers: { location: `${TEST_ACCESS_TEAM}/cdn-cgi/access/certs` } });
  }
  return new Response(null, { status: 503 });
}
