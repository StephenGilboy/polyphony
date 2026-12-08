// Generated from crates/counterpoint-wasm/schema/chat_call_context.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A chat call context as it travels from the Gateway's shell (D-198):
 * Cadence's own facts about a call from the public chat. It has no subject
 * field: its Subject is the chat Subject, and its Scopes must be ones the
 * chat Subject may hold (the Public scope set at most), checked by
 * `CallContext::chat` before routing.
 */
export interface ChatCallContext {
  /**
   * The chat's Grant.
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
   * The chat's Scopes, as the OAuth scope string (space-separated,
   * ascending, each once): Public Scopes only.
   */
  token_scopes: string;
}
