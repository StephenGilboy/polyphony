// The TokenAuthority seam (CAD-0002): the only source of a request's
// Subject, Grant and Scopes. Fermata implements it (FER-0004); on staging,
// CAD-0010's Access authority does, by replacing access_authority/index.ts
// and nothing else. Production has none until then, so Cadence refuses
// every request there (and the deploy never sends it there, D-18).
import type { AccessIdentity } from "@polyphony/counterpoint";
import { accessAuthority } from "./access_authority/index.ts";

/** A token's call context, or a refusal. */
export type Authenticated = { ok: true; subject: string; grant: string; scopes: string } | { ok: false; status: 401 };

export interface TokenAuthority {
  /**
   * Resolves the request's bearer token to who it acts for, its Grant and
   * its Scopes (the OAuth scope string), or refuses. `access` is who
   * Cloudflare Access admitted, set only by Cadence's own verified Access
   * gate on staging (never read from a header by the authority).
   */
  authenticate(request: Request, context: { readonly access: AccessIdentity | null }): Promise<Authenticated>;
}

/** The authority for an environment: staging's Access authority, and none anywhere else (tests and the dev entry inject one). */
export function authorityFor(environment: unknown): TokenAuthority | undefined {
  return environment === "staging" ? accessAuthority() : undefined;
}
