// Generated from crates/fugue-wasm/schema/listed_page.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type ListedPage = ListedPage1 | null;

/**
 * The Page the index lists at an address: its slug and the version whose
 * stored text the shell reads, nothing else.
 */
export interface ListedPage1 {
  /**
   * The slug.
   */
  slug: string;
  /**
   * The listed version: the SHA-256 of its stored bytes.
   */
  version: string;
}
