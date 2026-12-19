// Generated from crates/repertoire-core/schema/record.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A stored Lesson: published or withdrawn. Superseded is never stored.
 */
export type Record = Lesson | Withdrawn;

/**
 * Published.
 */
export interface Lesson {
  state: "published";
}
/**
 * Withdrawn.
 */
export interface Withdrawn {
  state: "withdrawn";
}
