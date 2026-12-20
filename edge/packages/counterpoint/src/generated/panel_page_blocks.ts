// Generated from crates/counterpoint/schema/panel_page_blocks.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One Block of a Page, in order. On the wire `{"type": "own"}` or
 * `{"type": "panel", "kind": ..., "args": {...}}`, with no other member.
 */
export type PageBlock =
  | {
      type: "own";
    }
  | {
      /**
       * Its arguments, a JSON object.
       */
      args: {
        [k: string]: unknown;
      };
      /**
       * The Panel kind's name.
       */
      kind: string;
      type: "panel";
    };

/**
 * A Page's place and its Blocks, in order.
 */
export interface PageBlocks {
  /**
   * Its Blocks, in order.
   */
  blocks: PageBlock[];
  /**
   * Where the Page is.
   */
  place: "home" | "path";
}
