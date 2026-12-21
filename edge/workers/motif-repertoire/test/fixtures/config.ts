// Repertoire's test configuration (REP-0003): a synthetic Library config
// and a made-up Owner SubjectId, bound in vitest.config.ts only. Nothing
// here is committed in wrangler.jsonc, and the synthetic config is refused
// in production by the core.

/** A synthetic Library config (repertoire-core refuses `synthetic: true` in production). */
export const TEST_CONFIG = JSON.stringify({
  themes: ["ci", "merging", "security-checks", "testing"],
  security_themes: ["security-checks"],
  source_labels: ["Example project"],
  evidence_hosts: ["github.com", "example.org"],
  private_terms: ["Project Placeholder"],
  content_licence: "Example licence 1.0",
  shelf_expiry_days: 180,
  max_open_proposals: 200,
  max_import_batch: 20,
  approval_expiry_minutes: 15,
  synthetic: true,
});

/** The test Owner's SubjectId: 43 base64url characters, made up. */
export const TEST_OWNER = `${"R".repeat(42)}E`;

/** A Visitor's SubjectId, not the Owner's. */
export const TEST_VISITOR = `${"V".repeat(42)}E`;

/** The bindings the Workers-pool projects add, as Miniflare takes them. */
export const repertoireTestBindings = { REPERTOIRE_CONFIG: TEST_CONFIG, OWNER_SUBJECT_ID: TEST_OWNER } as const;
