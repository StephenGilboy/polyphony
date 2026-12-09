// Generated from crates/counterpoint/schema/ui_resource.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A view's URI: ui://<motif>/<view>, both parts 1 to 32 lower-case ASCII letters, digits and _, starting with a letter.
 */
export type ViewUri = string;

/**
 * A Motif view as resources/read returns it (MCP Apps), limited by D-63: HTML text only (no blob), no csp domains, no permissions, no domain. The checked resource Cadence passes on has the same shape with only uri, mimeType, text and _meta.ui.prefersBorder.
 */
export interface UiResource {
  _meta?: {
    ui?: {
      /**
       * Empty lists only: a view reaches no other origin.
       */
      csp?: {
        /**
         * @maxItems 0
         */
        baseUriDomains?: [];
        /**
         * @maxItems 0
         */
        connectDomains?: [];
        /**
         * @maxItems 0
         */
        frameDomains?: [];
        /**
         * @maxItems 0
         */
        resourceDomains?: [];
      };
      /**
       * Empty only: a view asks for no permission.
       */
      permissions?: {};
      prefersBorder?: boolean;
    };
  };
  /**
   * Exactly text/html;profile=mcp-app.
   */
  mimeType: "text/html;profile=mcp-app";
  /**
   * The view's HTML: the fixed prologue with its CSP meta tag, then content with every script and style inlined.
   */
  text: string;
  uri: ViewUri;
}
