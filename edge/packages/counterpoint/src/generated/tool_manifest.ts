// Generated from crates/counterpoint/schema/tool_manifest.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Who a Tool with a view is for: the model, the view itself (app-only), or
 * both (the default). Never read by an access rule: an app-only Tool needs
 * its Scope exactly like any Tool (D-63). CAD-0009 maps it to MCP's
 * `visibility` array.
 */
export type Visibility = "both" | "model" | "app";

/**
 * A Motif's list of Tools, plus the Contract version it was built against,
 * and the views its Tools open. Every Tool is named under the manifest's
 * Motif, and no Tool appears twice. Every view is under the manifest's
 * Motif, listed once, and named by a Tool.
 */
export interface ToolManifest {
  /**
   * The Contract version the Motif was built against.
   */
  contract: string;
  /**
   * The Motif these Tools belong to.
   */
  motif: string;
  /**
   * The Tools.
   */
  tools: ToolSpec[];
  /**
   * The views the Tools open, each with the SHA-256 of its HTML. Absent
   * means none.
   */
  views?: ViewSpec[];
}
/**
 * One Tool: its name, description, input JSON Schema and the Scope a caller
 * needs to see and call it.
 */
export interface ToolSpec {
  /**
   * MCP's Tool annotations: hints, never enforcement.
   */
  annotations?: ToolAnnotations | null;
  /**
   * What the Tool does. No invisible, bidi, variation-selector, tag or
   * control characters other than tab and newline.
   */
  description: string;
  /**
   * The JSON Schema of the Tool's arguments: an object with "type":
   * "object", nested at most 32 deep, only local references, no $id, no
   * x-mcp-header, no duplicate keys.
   */
  input_schema: {
    [k: string]: unknown;
  };
  /**
   * The Tool's name, under the manifest's Motif.
   */
  name: string;
  /**
   * The Scope a caller needs, belonging to the Tool's Motif.
   */
  required_scope: string;
  /**
   * The view the Tool opens, one its manifest lists, and who the Tool is
   * for. Never changes who may see or call the Tool.
   */
  ui?: ToolUi | null;
}
/**
 * MCP Tool annotations: hints only, never enforcement. readOnlyHint and
 * destructiveHint may not both be true. No other annotation is accepted.
 */
export interface ToolAnnotations {
  /**
   * The Tool may destroy data (meaningful only when not read-only).
   */
  destructiveHint?: boolean | null;
  /**
   * Calling the Tool again with the same arguments changes nothing more.
   */
  idempotentHint?: boolean | null;
  /**
   * The Tool reaches beyond its Motif's own data.
   */
  openWorldHint?: boolean | null;
  /**
   * The Tool changes nothing.
   */
  readOnlyHint?: boolean | null;
}
/**
 * The view a Tool opens, and who the Tool is for.
 */
export interface ToolUi {
  /**
   * The View URI, one the manifest lists.
   */
  view: string;
  /**
   * Who the Tool is for; "both" when absent.
   */
  visibility?: Visibility | null;
}
/**
 * One view of the Motif: its URI and the SHA-256 of its HTML.
 */
export interface ViewSpec {
  /**
   * The SHA-256 of the view's HTML, 64 lower-case hex characters.
   */
  sha256: string;
  /**
   * The View URI, under the manifest's Motif.
   */
  uri: string;
}
