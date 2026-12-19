// Generated from crates/antiphon-core/schema/owner_email.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A plain-text email to the Owner.
 */
export interface OwnerEmail {
  /**
   * Plain text, defanged, capped.
   */
  body: string;
  /**
   * Fixed wording, the Priority and the Category label only.
   */
  subject: string;
}
