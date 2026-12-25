// Generated from crates/repertoire-wasm/schema/approval_form.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * One form field: a boolean or a choice of words, each with a default.
 * Never a text field: the Owner confirms text, never types it.
 */
export type FormField =
  | {
      /**
       * `false` for every publish and security box.
       */
      default: boolean;
      /**
       * More about it, which a client may not show.
       */
      description?: string | null;
      /**
       * What the box says.
       */
      title: string;
      type: "boolean";
    }
  | {
      /**
       * The word chosen unless the Owner changes it.
       */
      default: string;
      /**
       * The words offered, each with the title the Owner reads.
       */
      oneOf: FormChoice[];
      /**
       * What the choice says.
       */
      title: string;
      type: "string";
    };

/**
 * The form the Owner answers to approve a Proposal: the exact text in
 * `message`, choices only in `requested_schema`.
 */
export interface ApprovalForm {
  /**
   * The Proposal: always one (FU-895), numbered 1 in its fields' names.
   */
  items: FormItem[];
  /**
   * Who may read it, the security flag, the title and where to read it all
   * in the first three lines, then [`APPROVAL_FRAMING`] and the Proposal's
   * exact text.
   */
  message: string;
  requested_schema: FormSchema;
}
/**
 * One Proposal in an [`ApprovalForm`]: its fields' names and what the
 * Worker keeps to check the answer against.
 */
export interface FormItem {
  /**
   * The Audience choice's name, `audience_<n>`.
   */
  audience: string;
  /**
   * The publish box's name, `publish_<n>`.
   */
  publish: string;
  /**
   * The Proposal's reference.
   */
  reference: string;
  /**
   * The security box's name, `security_<n>`, only when flagged.
   */
  security?: string | null;
  /**
   * The core's `security_change` when the form was made.
   */
  security_change: boolean;
  /**
   * Each site with a box of its own, new or on no public Lesson (D-451).
   * The retry confirms the ones ticked by the names and kinds kept here.
   */
  sites: FormSite[];
  /**
   * The Source label's box, `source_<n>`, only when the label is new or
   * on no public Lesson (D-450).
   */
  source?: string | null;
  /**
   * The SHA-256 of the Stored Proposal's exact bytes as read for the
   * form; the retry publishes only bytes with this hash.
   */
  stored_sha256: string;
}
/**
 * One Evidence site's box in an [`ApprovalForm`] or a [`WidenForm`].
 */
export interface FormSite {
  /**
   * The box's name, `site_1` to `site_5`.
   */
  field: string;
  /**
   * What the box said of the site, which is all a tick in it confirms.
   */
  kind: "new" | "not_public";
  /**
   * The site, whole, however its box's title had to cut it.
   */
  site: string;
}
/**
 * The choices.
 */
export interface FormSchema {
  /**
   * The fields.
   */
  properties: {
    [k: string]: FormField;
  };
  /**
   * Every field's name: a missing answer is asked again.
   */
  required: string[];
  /**
   * Always `object`.
   */
  type: "object";
}
/**
 * One titled option of a [`FormField::String`] choice.
 */
export interface FormChoice {
  /**
   * The word answered when it is chosen.
   */
  const: string;
  /**
   * What the Owner reads.
   */
  title: string;
}
