// Generated from crates/repertoire-core/schema/lookup.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * The answer to "show me Lesson `id`".
 */
export type Lookup =
  | View
  | {
      result: "not_found";
    };
/**
 * The Lesson, as this viewer may see it.
 */
export type View = {
  result: "found";
} & (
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
    }
);

/**
 * A published Lesson.
 */
export interface PublishedView {
  state: "published";
}
