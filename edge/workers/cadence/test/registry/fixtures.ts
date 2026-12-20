// A synthetic Health policy for Cadence's tests (CAD-0006). Test config
// only: deployed environments get theirs from deploy config (D-06, D-60),
// never from the repo.
export const TEST_HEALTH_POLICY = {
  open_after_failures: 3,
  close_after_successes: 2,
  probe_timeout_ms: 5000,
  slow_probe_ms: 2000,
  isolate_open_after: 2,
  isolate_cool_down_secs: 30,
  snapshot_fresh_secs: 10,
  snapshot_max_age_secs: 60,
} as const;

export const TEST_HEALTH_POLICY_TEXT = JSON.stringify(TEST_HEALTH_POLICY);

// The probe tests' policy (CAD-0006 PR 2): the same thresholds, but a probe
// timeout short enough that a hanging Motif costs a test about a second.
export const TEST_PROBE_HEALTH_POLICY = { ...TEST_HEALTH_POLICY, probe_timeout_ms: 1500, slow_probe_ms: 1000 } as const;

export const TEST_PROBE_HEALTH_POLICY_TEXT = JSON.stringify(TEST_PROBE_HEALTH_POLICY);
