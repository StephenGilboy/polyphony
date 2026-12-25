// Generated from crates/repertoire-wasm/schema/proposal_summary.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type Line60 = string;
export type LessonId = string;
/**
 * The site an Evidence link goes to: its host, with one leading `www.`
 * dropped when what is left still has a dot. A subdomain is a site of its
 * own, since on a shared host each one is another person's.
 */
export type Site = string;
export type ProposalRef = string;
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
   * Its Evidence links to a site that is not known, each by its place only:
   * a new site's name is the proposer's words, so it is never here.
   */
  new_sites: NewSiteSummary[];
  /**
   * What its Source label is close to, when it is new.
   */
  new_source_label?: NewLabelSummary | null;
  /**
   * Its Themes that are not known, each by its place only.
   */
  new_themes: NewThemeSummary[];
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
   * Its Source label, when known: on a published Lesson, or in the
   * config. A new one's words are the proposer's, so they are never here.
   */
  source_label?: Line60 | null;
  /**
   * Its known Themes: on a published Lesson, or in the config. A new
   * one's own words are the proposer's, so they are never here (D-401).
   */
  themes: Theme[];
}
/**
 * An Evidence link to a new site, without the site's name (D-451).
 */
export interface NewSiteSummary {
  /**
   * Up to three known sites close to it, best first.
   */
  close_to: Site[];
  /**
   * The link's place among the Proposal's Evidence, from 1.
   */
  position: number;
}
/**
 * A new Source label on a Proposal, without its words (D-450).
 */
export interface NewLabelSummary {
  /**
   * Up to three of the Proposals beside it with the same new label or a
   * close new one, best first, by reference only.
   */
  also_new_on: ProposalRef[];
  /**
   * How many more of them do.
   */
  also_new_on_more: number;
  /**
   * Up to three known labels close to it, best first.
   */
  close_to: Line60[];
}
/**
 * A new Theme on a Proposal, without its words: where it is, and what it is
 * close to.
 */
export interface NewThemeSummary {
  /**
   * Up to three of the Proposals beside it that carry the same new Theme
   * or a close new one, best first, by reference only.
   */
  also_new_on: ProposalRef[];
  /**
   * How many more of them do.
   */
  also_new_on_more: number;
  /**
   * Up to three known Themes close to it, best first.
   */
  close_to: Theme[];
  /**
   * Its place among the Proposal's Themes, from 1.
   */
  position: number;
}
