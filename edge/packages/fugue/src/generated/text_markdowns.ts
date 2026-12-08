// Generated from crates/fugue-wasm/schema/text_markdowns.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type TextMarkdowns = TextMarkdown[];

/**
 * One Text Block's Markdown twin.
 */
export interface TextMarkdown {
  /**
   * The Block's position in the Post.
   */
  block: number;
  /**
   * The Block in the Markdown subset, printed by the core.
   */
  markdown: string;
}
