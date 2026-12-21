// REP-0007: a made-up Library config for the deploy's tests, and a planted
// private term that no output may ever hold. Nothing here is anyone's.
export const PLANTED = "Quillfeather Orchard";
export const LICENCE = "Fixture licence 1.0";

/** The Owner's part of a Library config (no content_licence: the deploy composes it). */
export const LIBRARY = Object.freeze({
  themes: ["deploys", "testing", "security-checks"],
  security_themes: ["security-checks"],
  source_labels: ["Sample project", "Fixture project"],
  evidence_hosts: ["example.org"],
  private_terms: [PLANTED, "Brightwater Ledger"],
  shelf_expiry_days: 90,
  max_open_proposals: 25,
  max_import_batch: 10,
  approval_expiry_minutes: 15,
});

/** LIBRARY with `over` merged in, as POLYPHONY_REPERTOIRE_CONFIG's text. */
export const library = (over = {}) => JSON.stringify({ ...LIBRARY, ...over });
