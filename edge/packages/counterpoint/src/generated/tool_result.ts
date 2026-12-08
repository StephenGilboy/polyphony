// Generated from crates/counterpoint/schema/tool_result.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A Tool result: what a Motif returns for a Tool call, tagged by `kind`
 * (`ok` or `err`).
 *
 * The text and message are typed here, not bounded or filtered: they come
 * from a Motif and must be checked before they reach a model.
 */
export type ToolResult =
  | {
      /**
       * What the Tool returned.
       */
      content: Content[];
      kind: "ok";
    }
  | {
      /**
       * Why.
       */
      code: "invalid_arguments" | "not_found" | "unavailable" | "internal";
      kind: "err";
      /**
       * A message for the caller.
       */
      message: string;
    };
/**
 * One piece of a Tool result's content, in MCP's content shape.
 */
export type Content = {
  /**
   * The text.
   */
  text: string;
  type: "text";
};
