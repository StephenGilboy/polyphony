// Generated from crates/counterpoint/schema/lifetimes.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The four lifetimes as config gives them, in whole seconds, before they
 * are checked. Build [`Lifetimes`] with [`Lifetimes::new`] or
 * [`Lifetimes::from_config`].
 */
export interface Lifetimes {
  /**
   * How long an Access token lives, at most.
   */
  access_token: number;
  /**
   * How long the Owner's Grant lives.
   */
  grant_owner: number;
  /**
   * How long a Visitor's Grant lives.
   */
  grant_visitor: number;
  /**
   * How long a Sign-in link is usable after it is made.
   */
  sign_in_link: number;
}
