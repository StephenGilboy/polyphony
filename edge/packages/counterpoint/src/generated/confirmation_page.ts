// Generated from crates/counterpoint/schema/confirmation_page.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What the confirm page shows and where it goes next.
 */
export interface ConfirmationPage {
  /**
   * The kind's fixed return path.
   */
  return_path: string;
  /**
   * What will happen, in fixed words and counts only.
   */
  sentence: string;
}
