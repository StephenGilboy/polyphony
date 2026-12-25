// Generated from crates/repertoire-wasm/schema/widening_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What the Owner confirmed in a widening form: the hash it carried, and the
 * sites whose own boxes were ticked.
 */
export interface WideningWire {
  /**
   * The hash `audience_change` answered in the form.
   */
  hash: string;
  /**
   * The sites whose own boxes were ticked, at most `MAX_EVIDENCE`.
   */
  sites: ConfirmedSiteWire[];
}
/**
 * One site whose own box the Owner ticked.
 */
export interface ConfirmedSiteWire {
  /**
   * What its box said of it, as the form's item gave it.
   */
  kind: "new" | "not_public";
  /**
   * Its name, as the form's item gave it.
   */
  site: string;
}
