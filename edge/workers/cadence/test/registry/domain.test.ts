// CAD-0006: the registry's pure pieces. The Health policy is read from its
// setting's JSON text or refused by name; the log lines carry codes and ids
// only (security 4, 5).
import { describe, expect, it } from "vitest";
import { policyUnusableLine, probeFailedLine, skippedBindingLine, transitionLine } from "../../src/domain/registry/log.ts";
import { POLICY_SETTING, readPolicy } from "../../src/domain/registry/policy.ts";
import { TEST_HEALTH_POLICY, TEST_HEALTH_POLICY_TEXT } from "./fixtures.ts";

describe("the Health policy setting", () => {
  it("reads the eight values from JSON text", () => {
    expect(readPolicy(TEST_HEALTH_POLICY_TEXT)).toEqual({ ok: true, policy: TEST_HEALTH_POLICY });
  });

  it.each([
    [undefined, "missing"],
    ["", "missing"],
    [42, "missing"],
    ["{not json", "not_json"],
    ["[1,2]", "wrong_keys"],
    ["null", "wrong_keys"],
    [JSON.stringify({ ...TEST_HEALTH_POLICY, extra: 1 }), "wrong_keys"],
    [JSON.stringify({ ...TEST_HEALTH_POLICY, probe_timeout_ms: undefined }), "wrong_keys"],
    [JSON.stringify({ ...TEST_HEALTH_POLICY, probe_timeout_ms: "5000" }), "not_a_count"],
    [JSON.stringify({ ...TEST_HEALTH_POLICY, probe_timeout_ms: 1.5 }), "not_a_count"],
    [JSON.stringify({ ...TEST_HEALTH_POLICY, probe_timeout_ms: -1 }), "not_a_count"],
    [JSON.stringify({ ...TEST_HEALTH_POLICY, probe_timeout_ms: 2 ** 53 }), "not_a_count"],
  ])("refuses %j as %s", (text, problem) => {
    expect(readPolicy(text)).toEqual({ ok: false, problem });
  });

  it("names its setting", () => {
    expect(POLICY_SETTING).toBe("CADENCE_HEALTH_POLICY");
  });
});

describe("the registry's log lines", () => {
  it("gives a transition as one line: the Motif, and from, to and reason as code words, with whether the manifest changed", () => {
    expect(transitionLine("echo", { at: 1, from: "Offline", to: "Online", reason: "ProbeRecovered", manifest_changed: true })).toEqual({
      outcome: "motif_transition",
      motif: "echo",
      reason: "Offline:Online:ProbeRecovered:manifest_changed",
    });
    expect(transitionLine("echo", { at: 1, from: "Online", to: "Degraded", reason: "ProbeTimeout", manifest_changed: false }).reason).toBe("Online:Degraded:ProbeTimeout");
  });

  it("adds how the Owner acted, when it was the Owner", () => {
    expect(transitionLine("echo", { at: 1, from: "Online", to: "Disabled", reason: "OwnerDisabled", manifest_changed: false, via: "CommandLine" }).reason).toBe(
      "Online:Disabled:OwnerDisabled:CommandLine",
    );
  });

  it("names a failed probe by its binding and a code, never the Motif's words", () => {
    expect(probeFailedLine("MOTIF_ECHO", "threw")).toEqual({ outcome: "registry_probe_failed", reason: "MOTIF_ECHO:threw" });
  });

  it("names a skipped binding and nothing else", () => {
    expect(skippedBindingLine("MOTIF_CADENCE")).toEqual({ outcome: "registry_binding_skipped", reason: "MOTIF_CADENCE" });
  });

  it("names the unusable setting and its problem, never its value", () => {
    expect(policyUnusableLine("not_json")).toEqual({ outcome: "registry_policy_unusable", reason: "CADENCE_HEALTH_POLICY:not_json" });
  });
});
