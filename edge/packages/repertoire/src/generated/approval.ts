// Generated from crates/repertoire-wasm/schema/approval.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The site an Evidence link goes to: its host, with one leading `www.`
 * dropped when what is left still has a dot. A subdomain is a site of its
 * own, since on a shared host each one is another person's.
 */
export type Site = string;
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

/**
 * What the Owner confirms at Approval: the exact text under the chosen
 * Audience, its hash, and whether the form must ask for the security
 * tick.
 */
export interface Approval {
  /**
   * The SHA-256 of `text`, which `publish` takes back as `confirmed`.
   */
  hash: string;
  /**
   * The core's `security_change` over this call's config and Records.
   * `publish` recomputes it and refuses a set flag without the tick.
   */
  security_change: boolean;
  /**
   * The Evidence sites the Owner must confirm by name under the chosen
   * Audience (D-451). `publish` works them out again too.
   */
  sites: Site[];
  /**
   * What the Source label needs under the chosen Audience. `publish`
   * works it out again from the labels given then.
   */
  source:
    | {
        check: "known";
      }
    | {
        check: "confirm";
      }
    | {
        check: "same_as";
        /**
         * The label to use, one the caller may already see.
         */
        known: string;
      };
  text: ApprovedText;
}
/**
 * Every field the Owner confirms, the Audience included.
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
   * One to three Themes.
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
