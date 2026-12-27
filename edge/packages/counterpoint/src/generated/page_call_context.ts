// Generated from crates/counterpoint-wasm/schema/page_call_context.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A page's call context as it travels from the Gateway's shell (D-463): one
 * Scope of the Reach `Page`. It has no subject and no grant field: nobody is
 * signed in, and `CallContext::page_scope` sets both.
 */
export interface PageCallContext {
  /**
   * Cadence's issuer in this environment, from config (D-104).
   */
  issuer: string;
  /**
   * The request the call belongs to.
   */
  request: string;
  /**
   * The one Scope the call needs. Any but a page call's is refused.
   */
  scope: string;
}
