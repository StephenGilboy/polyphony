// Generated from crates/fugue-wasm/schema/answers_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What `public_post` shows beside a Post.
 */
export interface AnswersWire {
  /**
   * The featured Responses' stored rows, each as its stored text, in the
   * order the shell stores them; each is checked again by `feature`.
   */
  featured: string[];
  /**
   * Each Poll's counts, by Poll id.
   */
  polls: {
    [k: string]: TallyCountsWire;
  };
  reactions: TallyCountsWire1;
}
/**
 * The two sides of a tally the shell counted: verified and web, never mixed.
 */
export interface TallyCountsWire {
  /**
   * Verified senders' counts.
   */
  verified: {
    [k: string]: number;
  };
  /**
   * Chat and web visitors' counts.
   */
  web: {
    [k: string]: number;
  };
}
/**
 * The two sides of a tally the shell counted: verified and web, never mixed.
 */
export interface TallyCountsWire1 {
  /**
   * Verified senders' counts.
   */
  verified: {
    [k: string]: number;
  };
  /**
   * Chat and web visitors' counts.
   */
  web: {
    [k: string]: number;
  };
}
