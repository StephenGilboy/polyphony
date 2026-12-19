// Generated from crates/repertoire-wasm/schema/lessons_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What one viewer may see of a Lesson.
 */
export type View =
  | PublishedView
  | {
      /**
       * The Lesson's id.
       */
      id: string;
      /**
       * Why.
       */
      reason: "privacy" | "harmful" | "mistaken" | "duplicate";
      state: "withdrawn";
      /**
       * When it was withdrawn.
       */
      withdrawn: string;
    };

/**
 * The Lessons a viewer may see, in the order asked for, and the same
 * Lessons as framed text (`LIBRARY_FRAMING` first). A hidden or missing
 * id is in neither.
 */
export interface LessonsAnswer {
  /**
   * What the viewer may see of each Lesson found.
   */
  found: View[];
  /**
   * The framed text for a model.
   */
  text: string;
}
/**
 * A published Lesson.
 */
export interface PublishedView {
  state: "published";
}
