// Generated from crates/repertoire-wasm/schema/in_use_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What published Lessons use, as the Worker read it from D1 (D-401, D-450):
 * their Themes and their Source labels, most used first.
 */
export interface InUseWire {
  /**
   * The Source labels, at most `MAX_USED_LABELS`.
   */
  labels: string[];
  /**
   * The Themes, at most `MAX_USED_THEMES`.
   */
  themes: string[];
}
