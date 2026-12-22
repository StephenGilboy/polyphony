// Generated from crates/repertoire-wasm/schema/proposal_summary.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type Line60 = string;
export type LessonId = string;
/**
 * A Theme: lowercase letters, digits and `-`, at most
 * [`MAX_THEME_CHARS`].
 */
export type Theme = string;

/**
 * A Stored Proposal as the Owner's list shows it. No title, text or
 * review note: nothing an agent wrote, so nothing in the list can carry
 * instructions to the Owner's model (B23).
 */
export interface ProposalSummary {
  /**
   * Its Basis.
   */
  basis: "measured" | "observed" | "judgement";
  /**
   * The client that proposed it.
   */
  client:
    | {
        kind: "name";
        label: Line60;
      }
    | {
        kind: "id";
        label: string;
      };
  /**
   * The rest of the Lessons found, in that order: the closest in the
   * library, with too little in common to call duplicates.
   */
  closest_lessons: LessonId[];
  /**
   * The published Lessons it likely repeats: of the up to three the
   * Worker found with `duplicate_words`, those that share enough of its
   * telling words (FU-865), in the order found.
   */
  likely_duplicates: LessonId[];
  /**
   * The day it was proposed.
   */
  proposed: string;
  /**
   * The reference.
   */
  reference: string;
  /**
   * The core's `security_change` over this call's config and Records.
   */
  security_change: boolean;
  /**
   * Its Source label, as checked when proposed.
   */
  source_label: string;
  /**
   * Its Themes, as checked when proposed.
   */
  themes: Theme[];
}
