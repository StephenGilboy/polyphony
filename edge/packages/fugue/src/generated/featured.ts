// Generated from crates/fugue-core/schema/featured.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A public answer: its `body` and the frame's `licence`, `about` and
 * `source`, as fixed fields (D-103, D-104, D-119). Only
 * [`PublicAnswer::new`] makes one, and it needs a [`PublicFrame`], which only
 * [`check_config`](crate::check_config) makes.
 */
export interface FeaturedAnswer {
  /**
   * The `about` sentence.
   */
  about: string;
  body: FeaturedList;
  licence: Licence;
  /**
   * Where the code that serves this is.
   */
  source: string;
}
/**
 * The answer's body.
 */
export interface FeaturedList {
  /**
   * The featured Responses.
   */
  featured: FeaturedResponse[];
}
/**
 * A featured Response as readers see it. Only [`feature`] makes one.
 *
 * Renderers escape `name` and `text` (FU-209): they are never markup, and
 * they hold no link to make.
 */
export interface FeaturedResponse {
  /**
   * The kind.
   */
  kind: "thought" | "question" | "correction" | "experience";
  /**
   * The stated name or "a reader".
   */
  name: string;
  /**
   * The text with every link removed, cut to `readers.featured_max_chars`.
   */
  text: string;
  /**
   * The fixed label.
   */
  words: "A reader's words, shown with their consent; they keep their rights in them";
}
/**
 * The content licence.
 */
export interface Licence {
  /**
   * The licence's name.
   */
  name: string;
  /**
   * The notice a reader sees, for example what needs permission.
   */
  notice: string;
  /**
   * The licence-request pointer: how to ask for other terms, through
   * Antiphon; never an email address (D-103).
   */
  requests: string;
  /**
   * Where its text is.
   */
  url: string;
}
