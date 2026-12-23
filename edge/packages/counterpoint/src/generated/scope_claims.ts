// Generated from crates/counterpoint/schema/scope_claims.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type Scope = string;
/**
 * The Scopes: at least one, sorted ascending, each once.
 */
export type ScopeSet = Scope[];
export type SubjectId = string;

/**
 * Scope claims: what Cadence vouches for when it calls a Motif's Tool.
 * Signed by Cadence; lifetime at most 60 seconds; every Scope belongs to
 * the audience Motif.
 */
export interface ScopeClaims {
  /**
   * The Motif the claims are meant for.
   */
  audience: string;
  /**
   * The one call the claims are for; absent when they name none.
   */
  call?: NamedCall | null;
  /**
   * When the claims expire; refused at and after this time.
   */
  expires_at: number;
  /**
   * The Grant the call is made under.
   */
  grant: string;
  /**
   * When the claims were issued.
   */
  issued_at: number;
  /**
   * Cadence's canonical MCP URL in this environment.
   */
  issuer: string;
  /**
   * The request the claims belong to.
   */
  request: string;
  scopes: ScopeSet;
  /**
   * Who the call is for.
   */
  subject: SubjectId | "chat";
}
/**
 * The one call the claims are for (D-409): its Tool, and one SHA-256 over
 * the texts sent beside the claims.
 */
export interface NamedCall {
  /**
   * The digest of the call's texts: 64 lower-case hex characters.
   */
  sha256: string;
  /**
   * The Tool, one of the audience Motif's.
   */
  tool: string;
}
