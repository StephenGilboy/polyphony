// Generated from crates/repertoire-wasm/schema/audience_change_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What setting a published Lesson's Audience needs.
 */
export type AudienceChangeAnswer =
  | {
      change: "narrows";
      /**
       * Whether the Audience changed.
       */
      changed: boolean;
      /**
       * The bytes `Record::to_bytes` wrote, as text; store exactly these.
       */
      stored_record: string;
    }
  | {
      change: "widens";
      form: WidenForm;
    };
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
 * The form, with the hash and the stored Record's SHA-256.
 */
export interface WidenForm {
  /**
   * The hash [`rewiden`] takes back as `confirmed`.
   */
  hash: string;
  /**
   * The Lesson.
   */
  lesson: string;
  /**
   * Who may read it now and after, the title and where to read it all in
   * the first three lines, then [`WIDEN_FRAMING`] and the Lesson's exact
   * text under the new Audience.
   */
  message: string;
  /**
   * Whether the box names the Source label, because no public Lesson
   * shows it. The retry asks for the form again: when it says so now and
   * the form the Owner answered didn't, nothing is widened (D-450).
   */
  names_source: boolean;
  /**
   * The SHA-256 of the stored Record's exact bytes as read for the form;
   * the retry writes only over bytes with this hash.
   */
  record_sha256: string;
  requested_schema: FormSchema;
  /**
   * Each Evidence site with a box of its own, because no public Lesson
   * links to it (D-451). [`rewiden`] takes back the ones ticked, by the
   * names and kinds kept here.
   */
  sites: FormSite[];
}
/**
 * The box `widen`, then one for each site in `sites`, all default `false`.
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
