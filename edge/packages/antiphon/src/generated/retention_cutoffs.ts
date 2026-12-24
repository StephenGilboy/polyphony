// Generated from crates/antiphon-core/schema/retention_cutoffs.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What is due on one day, as minutes to compare a column with: a time
 * *before* the cutoff is due.
 */
export interface RetentionCutoffs {
  /**
   * For the minute a Message was last handled.
   */
  handled: number;
  /**
   * For the minute a Message became Spam. Also the oldest arrival a
   * sender's own list shows (D-447).
   */
  spam: number;
  /**
   * For the minute a Message arrived, or a Mark was changed.
   */
  unhandled: number;
}
