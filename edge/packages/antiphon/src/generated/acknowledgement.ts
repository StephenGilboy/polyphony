// Generated from crates/antiphon-core/schema/acknowledgement.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The fixed answer to a send. It depends on the Category and the reference
 * only, so every sender gets the same answer whatever Triage, standing or
 * Fit hints say.
 */
export interface Acknowledgement {
  /**
   * The Category's Closing line.
   */
  closing: string;
  /**
   * The fixed sentence.
   */
  delivered: string;
  /**
   * The Message's reference.
   */
  reference: string;
}
