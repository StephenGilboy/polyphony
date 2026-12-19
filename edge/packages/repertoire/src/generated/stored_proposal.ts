// Generated from crates/repertoire-core/schema/stored_proposal.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type Line60 = string;
export type SketchRef = string;
export type Prose600 = string;
/**
 * One Evidence item: a link to an allowlisted host, or one sentence
 * describing private evidence without identifying it (D-344).
 */
export type Evidence =
  | {
      link: HttpsUrl;
    }
  | {
      described: Line300;
    };
export type HttpsUrl = string;
export type Line300 = string;
/**
 * A Theme: lowercase letters, digits and `-`, at most
 * [`MAX_THEME_CHARS`].
 */
export type Theme = string;
export type Date = string;
export type ProposalRef = string;

/**
 * A Proposal as the Worker stores it: with its random reference, the
 * client that proposed it and the day (GLOSSARY, Stored Proposal). Its
 * state (open, declined, approved) is the Worker's, not a rule.
 */
export interface StoredProposal {
  /**
   * Who wrote a Sketch, as readers see it. Only [`ClientLabel::from_name`]
   * makes one; [`read_sketch`](crate::read_sketch) and
   * [`read_stored_proposal`](crate::read_stored_proposal) read one back.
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
  proposal: Proposal;
  proposed: Date;
  reference: ProposalRef;
}
/**
 * A Lesson waiting for the Owner. Only [`check_proposal`] makes one;
 * [`read_stored_proposal`](crate::read_stored_proposal) reads one back.
 */
export interface Proposal {
  from_sketch?: SketchRef | null;
  review_note?: Prose600 | null;
  synthetic?: boolean;
  text: ApprovedText;
}
/**
 * Every field the Owner confirms at Approval, in a fixed order. Its hash
 * is what the Owner's confirmation names (D-345, D-352).
 */
export interface ApprovedText {
  /**
   * Applies when.
   */
  applies_when: string;
  /**
   * Who may see it.
   */
  audience: string;
  /**
   * Basis.
   */
  basis: "measured" | "observed" | "judgement";
  /**
   * Zero to five Evidence items.
   */
  evidence: Evidence[];
  /**
   * The month it happened.
   */
  happened: string;
  /**
   * Source label.
   */
  source_label: string;
  /**
   * Earlier Lessons this one supersedes.
   */
  supersedes: Supersede[];
  /**
   * One to three Themes from the vocabulary.
   */
  themes: Theme[];
  /**
   * Title.
   */
  title: string;
  /**
   * What happened.
   */
  what_happened: string;
  /**
   * What we learned.
   */
  what_we_learned: string;
}
/**
 * A link from a Lesson to an earlier one it supersedes.
 */
export interface Supersede {
  /**
   * The earlier Lesson.
   */
  id: string;
  /**
   * How.
   */
  kind: "replaces" | "narrows" | "contradicts";
}
