// Generated from crates/repertoire-wasm/schema/framed_lookup.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What `framed_lookup` answers: the Lesson as the caller may see it with
 * the framed text, or `not_found`, the same for a hidden Lesson and a
 * missing one (D-352).
 */
export type FramedLookup =
  | {
      result: "found";
      /**
       * The framed text for a model.
       */
      text: string;
      /**
       * What the caller may see of it.
       */
      view:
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
    }
  | {
      result: "not_found";
    };

/**
 * A published Lesson.
 */
export interface PublishedView {
  state: "published";
}
