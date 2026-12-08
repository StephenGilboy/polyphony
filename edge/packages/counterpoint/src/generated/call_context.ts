// Generated from crates/counterpoint-wasm/schema/call_context.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Call context as it travels from the Gateway's shell: Cadence's own facts
 * about a Tool call, never the client's token. Every field goes through
 * Counterpoint's own parser.
 */
export interface CallContext {
  /**
   * The Grant the token belongs to.
   */
  grant: string;
  /**
   * Cadence's issuer in this environment, from config (D-104).
   */
  issuer: string;
  /**
   * The request the call belongs to.
   */
  request: string;
  /**
   * Who the token acts for: always a SubjectId; `chat` is refused here
   * (D-198).
   */
  subject: string;
  /**
   * Every Scope the token holds, of any Motif, as the OAuth scope string
   * (space-separated, ascending, each once).
   */
  token_scopes: string;
}
