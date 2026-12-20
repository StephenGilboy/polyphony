// CAD-0006 PR 3 (D-390): the Health policy's probe timeout is capped at half
// of Cadence's one-minute Cron Trigger. Counterpoint refuses a policy over
// the cap; the deploy checks the same number from a plain copy in testkit
// (it loads no WASM), and this test fails if the copy drifts.
import { MAX_PROBE_TIMEOUT_MS, type HealthPolicy, judgeProbe } from "@polyphony/counterpoint";
import { MAX_PROBE_TIMEOUT_MS as DEPLOY_COPY, cadenceHealthPolicyProblem } from "@polyphony/testkit/environments";
import { describe, expect, it } from "vitest";
import parity from "./fixtures/health_parity.json";

const policy = parity.fold[0]!.policy as HealthPolicy;
const answer = "TimedOut" as const;

describe("the probe timeout cap", () => {
  it("is half of a one-minute cron, from Rust's limits", () => {
    expect(MAX_PROBE_TIMEOUT_MS).toBe(60_000 / 2);
  });

  it("security: the deploy's plain copy equals Counterpoint's, so the deploy and the probe can't disagree", () => {
    expect(DEPLOY_COPY).toBe(MAX_PROBE_TIMEOUT_MS);
    const at = JSON.stringify({ ...policy, probe_timeout_ms: MAX_PROBE_TIMEOUT_MS });
    const over = JSON.stringify({ ...policy, probe_timeout_ms: MAX_PROBE_TIMEOUT_MS + 1 });
    expect(cadenceHealthPolicyProblem(at)).toBeNull();
    expect(cadenceHealthPolicyProblem(over)).toMatch(/POLYPHONY_CADENCE_HEALTH_POLICY/);
  });

  it("security: given a policy over the cap, Counterpoint refuses it; at the cap it judges", () => {
    const refused = judgeProbe("echo", answer, { ...policy, probe_timeout_ms: MAX_PROBE_TIMEOUT_MS + 1 });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.type).toBe("InvalidHealthPolicy");
    expect(judgeProbe("echo", answer, { ...policy, probe_timeout_ms: MAX_PROBE_TIMEOUT_MS }).ok).toBe(true);
  });
});
