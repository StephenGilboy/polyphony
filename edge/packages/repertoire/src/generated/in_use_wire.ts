// Generated from crates/repertoire-wasm/schema/in_use_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What published Lessons use, as the Worker read it from D1 (D-401, D-450,
 * D-451): their Themes, their Source labels and the sites their Evidence
 * links go to, most used first.
 */
export interface InUseWire {
  /**
   * The Source labels, at most `MAX_USED_LABELS`.
   */
  labels: string[];
  /**
   * The links' hosts, at most `MAX_USED_SITES`, with or without `www.`.
   */
  sites: string[];
  /**
   * The Themes, at most `MAX_USED_THEMES`.
   */
  themes: string[];
}
