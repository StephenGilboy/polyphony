// Generated from crates/counterpoint/schema/subject_kind.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * What kind of Subject a Grant is for. The chat Subject is never one: it
 * holds no Grant (D-198).
 */
export type SubjectKind = "Visitor" | "Owner";
