// Antiphon's test configuration (ANT-0003 PR 3): the send limits the tests
// run under. Test values only: no deployed limit number is in the repo
// (D-06). Until ANT-0008 fills them at deploy, no deployed level has
// ANTIPHON_SEND_LIMITS or SEND_BURST_LIMIT, so every deployed send is
// refused (limits_unset); the tests supply both.
export const TEST_SEND_LIMITS = {
  burst_per_minute: 10,
  per_hour: 3,
  per_day: 5,
  global_per_day: 8,
  duplicate_window_minutes: 60,
} as const;

/** The Owner in tests: a made-up SubjectId (OWNER_SUBJECT_ID, which ANT-0008 adds to the deployed levels). */
export const TEST_OWNER = `${"O".repeat(42)}w`;

/** The bindings the Workers-pool projects add, as Miniflare takes them. */
export const antiphonTestBindings = { ANTIPHON_SEND_LIMITS: JSON.stringify(TEST_SEND_LIMITS), OWNER_SUBJECT_ID: TEST_OWNER } as const;
