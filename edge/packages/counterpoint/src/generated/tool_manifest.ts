// Generated from crates/counterpoint/schema/tool_manifest.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A Motif's list of Tools, plus the Contract version it was built against.
 * Every Tool is named under the manifest's Motif, and no Tool appears twice.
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
}
/**
 * One Tool: its name, description, input JSON Schema and the Scope a caller
 * needs to see and call it.
 */
export interface ToolSpec {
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
}
