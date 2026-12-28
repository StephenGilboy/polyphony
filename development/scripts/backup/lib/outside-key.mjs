// The names and shape of the Backblaze keys (OPS-0005 PR 5, D-399), read by
// the setup that makes them (outside-store.mjs), the deploy and the daily check.
// A key is stored as `<key id>:<key>`, in one secret, so half of one can't be.
export const ADD_KEY = "POLYPHONY_BACKUP_OUTSIDE_KEY";
export const READ_KEY = "POLYPHONY_BACKUP_OUTSIDE_READ_KEY";
export const LIST_KEY = "POLYPHONY_BACKUP_OUTSIDE_LIST_KEY";

/** What production-plan names for a component instead of a copy's id, when the run may only look for one at Backblaze and bring it in (losses.mjs). */
export const OUTSIDE = "backblaze";

export const isKey = (text) => typeof text === "string" && /^[0-9a-f]+:[\x21-\x7e]+$/.test(text);

/** Whether it is a limited key. The account's master key can do anything, and its id is the account's own 12 digits. */
export const isOutsideKey = (text) => isKey(text) && text.indexOf(":") > 12;

/** The release dry run's public stand-in for the Worker's key (D-373), never a real one. */
export const OUTSIDE_KEY_STAND_IN = "000000000000000000000dead:dry-run-stand-in";

/**
 * The listing key as it is stored: with when it was made in front. The daily
 * check waits for the first copies from then, which only the setup can say:
 * anything at Backblaze itself, the Worker's key could write again.
 */
export const datedKey = (key, at) => `${at}@${key}`;
export function readDatedKey(text) {
  const [, at, key] = /^(\d{10})@(.+)$/.exec(text ?? "") ?? [];
  return isKey(key) ? { key, madeAt: Number(at) } : null;
}

/** The one file the setup adds, to try its keys, and hides again. */
export const TRIAL = "sets/setup-check";
