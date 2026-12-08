// Generated from crates/fugue-core/schema/sorter_output.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The sorter's output schema, as FUG-0006 hands it to JSON mode: the same
 * schema [`check_sorter`] reads. Exported as `schema/sorter_output.schema.json`.
 */
export interface SorterOutput {
  /**
   * How constructive, 0 to 100; civil disagreement is constructive.
   */
  constructive: number;
  /**
   * Whether it harasses someone (abuse aimed at a person, not at ideas).
   */
  harassment?: boolean | null;
  /**
   * How on topic for the Post, 0 to 100.
   */
  on_topic: number;
  /**
   * How spammy the Response is, a whole number from 0 to 100.
   */
  spam: number;
  /**
   * One line for the Owner: what the Response says. No markup.
   */
  summary: string;
}
