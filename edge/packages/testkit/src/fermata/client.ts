// A scripted OAuth client for Fermata's tests (FER-0004): registers by DCR
// or names a Client ID Metadata Document, runs the code flow with PKCE S256,
// redeems, refreshes and revokes. It speaks only through the `send` it is
// given (the Worker's fetch in the Workers pool), never the network.
import { TESTKIT_MARKER } from "../claims.ts";

export type Send = (request: Request) => Promise<Response>;

export type Pkce = { readonly verifier: string; readonly challenge: string };

export type AuthorizeParams = {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly challenge?: string | null;
  readonly method?: string | null;
  readonly scope?: string;
  readonly state?: string;
  readonly resource?: string | null;
  readonly responseType?: string;
};

export type Tokens = { readonly access_token: string; readonly refresh_token?: string; readonly scope: string; readonly expires_in: number; readonly token_type: string; readonly resource?: string };

export const TEST_CLIENT_MARKER = `${TESTKIT_MARKER}:fermata-client`;
export const TEST_REDIRECT_URI = "https://client.example.test/callback";

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A fresh PKCE verifier and its S256 challenge. */
export async function pkce(): Promise<Pkce> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge: b64url(digest) };
}

/** A client of Fermata at `origin` (the OAuth issuer's origin), for the resource `resource`. */
export function testClient(opts: { send: Send; origin: string; issuer: string; resource: string }) {
  const url = (path: string) => `${opts.origin}${path}`;
  const form = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
    opts.send(new Request(url(path), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(fields).toString() }));

  return {
    /** Registers by DCR; answers the response and, on success, the client id. */
    async register(metadata: Record<string, unknown> = {}): Promise<{ response: Response; clientId: string | null }> {
      const body = { client_name: "Fixture Client", redirect_uris: [TEST_REDIRECT_URI], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], ...metadata };
      const response = await opts.send(new Request(url("/oauth/register"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      const doc = response.ok ? ((await response.clone().json()) as { client_id?: string }) : {};
      return { response, clientId: typeof doc.client_id === "string" ? doc.client_id : null };
    },

    /** The authorization URL for `p` (S256 unless told otherwise; the resource unless null). */
    authorizeUrl(p: AuthorizeParams): string {
      const u = new URL(url("/oauth/authorize"));
      u.searchParams.set("response_type", p.responseType ?? "code");
      u.searchParams.set("client_id", p.clientId);
      u.searchParams.set("redirect_uri", p.redirectUri);
      if (p.challenge !== null && p.challenge !== undefined) u.searchParams.set("code_challenge", p.challenge);
      if (p.method !== null) u.searchParams.set("code_challenge_method", p.method ?? "S256");
      if (p.scope !== undefined) u.searchParams.set("scope", p.scope);
      u.searchParams.set("state", p.state ?? "fixture-state");
      if (p.resource !== null) u.searchParams.set("resource", p.resource ?? opts.resource);
      return u.toString();
    },

    authorize(p: AuthorizeParams): Promise<Response> {
      return opts.send(new Request(this.authorizeUrl(p), { redirect: "manual" }));
    },

    /** The code, state and iss of a redirect back to the client, or null. */
    codeFrom(response: Response): { code: string; state: string | null; iss: string | null; location: URL } | null {
      const loc = response.headers.get("location");
      if (response.status < 300 || response.status > 399 || loc === null) return null;
      const u = new URL(loc);
      const code = u.searchParams.get("code");
      return code === null ? null : { code, state: u.searchParams.get("state"), iss: u.searchParams.get("iss"), location: u };
    },

    exchange(clientId: string, code: string, verifier: string, extra: Record<string, string> = {}): Promise<Response> {
      return form("/oauth/token", { grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: TEST_REDIRECT_URI, resource: opts.resource, ...extra });
    },

    refresh(clientId: string, refreshToken: string, extra: Record<string, string> = {}): Promise<Response> {
      return form("/oauth/token", { grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken, resource: opts.resource, ...extra });
    },

    /** RFC 7009 revocation at the token endpoint. */
    revoke(clientId: string, token: string, hint?: string): Promise<Response> {
      return form("/oauth/token", { client_id: clientId, token, ...(hint === undefined ? {} : { token_type_hint: hint }) });
    },

    /** The whole code flow for a client: authorize (the seam signs in), redeem; answers the tokens and the code. */
    async signInAndRedeem(clientId: string, scope?: string): Promise<{ tokens: Tokens; code: string; verifier: string; response: Response }> {
      const { verifier, challenge } = await pkce();
      const a = await this.authorize({ clientId, redirectUri: TEST_REDIRECT_URI, challenge, ...(scope === undefined ? {} : { scope }) });
      const got = this.codeFrom(a);
      if (got === null) throw new Error(`${TEST_CLIENT_MARKER}: no code (status ${a.status})`);
      const response = await this.exchange(clientId, got.code, verifier);
      if (!response.ok) throw new Error(`${TEST_CLIENT_MARKER}: exchange failed (status ${response.status})`);
      return { tokens: (await response.clone().json()) as Tokens, code: got.code, verifier, response };
    },
  };
}

export type TestClient = ReturnType<typeof testClient>;
