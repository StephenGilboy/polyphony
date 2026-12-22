// Generated from crates/fugue-wasm/schema/next_page_index_status.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type PostSlug = string;

/**
 * What the core decided for a Page publish or unpublish.
 */
export interface NextPageIndexStatus {
  /**
   * The next index's generation; when unchanged, the current one.
   */
  generation: number;
  /**
   * The Slots the next index moves against the one it replaces.
   */
  slots: SlotChange[];
  /**
   * True when the version is already listed with the same Slot: nothing
   * is written.
   */
  unchanged: boolean;
}
/**
 * One Slot changing hands: which Page held it before and which holds it
 * after (none for no Page).
 */
export interface SlotChange {
  /**
   * The Page that held it, if any.
   */
  from?: PostSlug | null;
  /**
   * The Slot.
   */
  slot: "home";
  /**
   * The Page that holds it now, if any.
   */
  to?: PostSlug | null;
}
