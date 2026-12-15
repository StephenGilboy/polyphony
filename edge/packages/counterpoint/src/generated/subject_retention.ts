// Generated from crates/counterpoint/schema/subject_retention.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Whether the scheduled retention run may delete a Subject's email,
 * `subjects` row and last-used rows.
 */
export type SubjectRetention = "Keep" | "Forget";
