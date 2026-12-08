// Generated from crates/counterpoint/schema/scope_request.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type Scope = string;
/**
 * The Scopes asked for; the Public scope set when the request named
 * none (`defaulted`). What is granted is `grant_scopes` of these.
 */
export type ScopeSet = Scope[];

/**
 * A scope request, split: the Scopes asked for, and the OAuth-level tokens
 * as flags.
 */
export interface ScopeRequest {
  /**
   * Whether the request named no Scope, so `scopes` is the Public scope
   * set (D-195).
   */
  defaulted: boolean;
  /**
   * Whether the request held `offline_access`.
   */
  offline_access: boolean;
  scopes: ScopeSet;
}
