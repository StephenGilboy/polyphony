// Generated from crates/antiphon-wasm/schema/confirm_request.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What `confirm_request` answers: the claim bytes to sign and the form to
 * show.
 */
export interface ConfirmRequest {
  /**
   * The claim's canonical bytes (UTF-8 JSON text). The Worker signs
   * them (HMAC) into the `requestState`, verifies the signature on the
   * retry and hands back only verified bytes.
   */
  claim: string;
  /**
   * The elicitation form (MCP form mode), prefilled with the Message.
   */
  schema: {
    [k: string]: unknown;
  };
}
