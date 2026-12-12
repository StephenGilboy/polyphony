// A Grant's shape and its library record's grace (FER-0004, D-255). Pure and
// free of Counterpoint, so pages and their Node tests can use it.

/**
 * How long the library keeps a Grant's record past the Grant's expiry, so a
 * late refresh reaches Fermata's callback and proves `expired` (drift 8).
 * Far above the library's 60 s refresh_token_expired floor; never a life
 * of anything: Fermata's callback refuses every refresh past the expiry.
 */
export const RECORD_GRACE_SECONDS = 6 * 60 * 60;

const GRANT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Whether `id` has a Grant id's shape (the library's alphabet, bounded). */
export function isGrantId(id: unknown): id is string {
  return typeof id === "string" && GRANT_ID.test(id);
}
