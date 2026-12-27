// What is Repertoire's own in its configuration (REP-0003). Pure. The issuer,
// the keys and the environment are the shared pipeline's to read
// (@polyphony/motif); repertoire-core still judges the Library config itself.

/** The Owner's Library config text (`REPERTOIRE_CONFIG`): present; repertoire-core checks the rest. */
export function parseRepertoireConfig(value: unknown): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly problem: "missing-repertoire-config" } {
  return typeof value === "string" && value.length > 0 ? { ok: true, value } : { ok: false, problem: "missing-repertoire-config" };
}

/**
 * The Owner SubjectId as the core is given it: the Worker's own
 * `OWNER_SUBJECT_ID` deploy variable, never a caller's value. Missing is the
 * empty string, which the core refuses as InvalidOwner (answered
 * unavailable), as it refuses an unfilled `{{owner-subject-id}}`: this
 * function never judges the value, so no Owner is ever guessed here.
 */
export function ownerValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}
