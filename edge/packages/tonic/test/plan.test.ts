// TON-0003's publish decisions, Tonic's Owner Tools' since TON-0007, one case per outcome
// (src/domain/plan.ts; the pointer history is test/history.test.ts). No IO: a snapshot of the
// target goes in, a refusal or an ordered list of writes comes out.
import { describe, expect, it } from "vitest";
import type { ProfileVersion } from "../src/domain/profile.ts";
import { type PointerState, type StoredState, planPublish, planRollback, planWithdraw } from "../src/domain/plan.ts";

const V1 = `${"A".repeat(42)}A` as ProfileVersion;
const V2 = `${"B".repeat(42)}A` as ProfileVersion;
const V3 = `${"C".repeat(42)}A` as ProfileVersion;
const KID = "tonic-staging-2";
const OLD = "tonic-staging-1";

const valid = (version: ProfileVersion, kid = KID): PointerState => ({ kind: "valid", version, kid });
const stored = (kid = KID): StoredState => ({ kind: "valid", kid });
const missing: StoredState = { kind: "missing" };
const none: PointerState = { kind: "none" };

describe("publish", () => {
  it("given nothing published, when a version is published, then the version is written and then the pointer moves to it", () => {
    const p = planPublish({ version: V1, kid: KID, current: none, stored: missing });
    expect(p).toEqual({ ok: true, steps: [{ op: "put-version", version: V1 }, { op: "put-pointer", version: V1 }], notes: [] });
  });

  it("given the document already current and stored under the run's key, when it is published again, then nothing is written", () => {
    const p = planPublish({ version: V1, kid: KID, current: valid(V1), stored: stored() });
    expect(p).toEqual({ ok: true, steps: [], notes: [] });
  });

  it("given a run interrupted after the version write, when it runs again, then only the pointer is written", () => {
    const p = planPublish({ version: V2, kid: KID, current: valid(V1), stored: stored() });
    expect(p).toEqual({ ok: true, steps: [{ op: "put-pointer", version: V2 }], notes: [] });
  });

  it("given the pointer current but its version missing from storage, when published again, then the version is written back and the pointer is left alone", () => {
    const p = planPublish({ version: V1, kid: KID, current: valid(V1), stored: missing });
    expect(p).toEqual({ ok: true, steps: [{ op: "put-version", version: V1 }], notes: [] });
  });

  it("given the stored version signed by a retired key, when it is published, then it is written again under the run's key", () => {
    const p = planPublish({ version: V1, kid: KID, current: valid(V1, OLD), stored: stored(OLD) });
    expect(p.ok && p.steps).toEqual([{ op: "put-version", version: V1 }, { op: "put-pointer", version: V1 }]);
  });

  it("given a current pointer that doesn't verify, when a version is published, then the plan says it replaces that pointer", () => {
    const p = planPublish({ version: V1, kid: KID, current: { kind: "unverified", rule: "signature", version: V3 }, stored: missing });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.steps).toEqual([{ op: "put-version", version: V1 }, { op: "put-pointer", version: V1 }]);
    expect(p.notes.join("\n")).toMatch(/replacing current pointer: it doesn't verify under this environment's keys \(signature\)/);
  });

  it("given a stored copy of the version that doesn't verify, when it is published, then the plan says it replaces it", () => {
    const p = planPublish({ version: V1, kid: KID, current: none, stored: { kind: "unverified", rule: "version:signature" } });
    expect(p.ok && p.notes.join("\n")).toMatch(/replacing stored version .*version:signature/);
  });
});

describe("rollback", () => {
  it("given a stored version signed with the run's key, when rolled back to, then only the pointer moves", () => {
    expect(planRollback({ version: V1, kid: KID, current: valid(V2), stored: stored() })).toEqual({ ok: true, steps: [{ op: "put-pointer", version: V1 }], notes: [] });
  });

  it("given a version that is not stored, when rolled back to, then nothing changes", () => {
    expect(planRollback({ version: V1, kid: KID, current: valid(V2), stored: missing })).toMatchObject({ ok: false, refusal: "not-stored" });
  });

  it("security: given a stored version that fails today's parser or its signature, when rolled back to, then it is refused", () => {
    for (const rule of ["parse:roles[0].title:control_character", "version:signature", "version:hash"]) {
      const p = planRollback({ version: V1, kid: KID, current: valid(V2), stored: { kind: "unverified", rule } });
      expect(p).toMatchObject({ ok: false, refusal: "target-unverified" });
      expect(!p.ok && p.detail).toContain(rule);
    }
  });

  it("given a version signed with a retired key, when rolled back to, then it is refused and says to publish the document again", () => {
    const p = planRollback({ version: V1, kid: KID, current: valid(V2), stored: stored(OLD) });
    expect(p).toMatchObject({ ok: false, refusal: "retired-key" });
    expect(!p.ok && p.detail).toMatch(/publish the document again/);
  });

  it("given the version already current, when rolled back to, then nothing is written", () => {
    expect(planRollback({ version: V1, kid: KID, current: valid(V1), stored: stored() })).toEqual({ ok: true, steps: [], notes: [] });
  });
});

describe("withdraw", () => {
  it("given a stored version that is not current, when withdrawn, then it is deleted", () => {
    expect(planWithdraw({ version: V1, current: valid(V2), stored: true })).toEqual({ ok: true, steps: [{ op: "delete-version", version: V1 }], notes: [] });
  });

  it("given the current version, when withdrawn, then it is refused, even when the pointer naming it doesn't verify", () => {
    expect(planWithdraw({ version: V1, current: valid(V1), stored: true })).toMatchObject({ ok: false, refusal: "is-current" });
    expect(planWithdraw({ version: V1, current: { kind: "unverified", rule: "signature", version: V1 }, stored: true })).toMatchObject({ ok: false, refusal: "is-current" });
  });

  it("given a version that is not stored, when withdrawn, then it is refused", () => {
    expect(planWithdraw({ version: V1, current: valid(V2), stored: false })).toMatchObject({ ok: false, refusal: "not-stored" });
  });
});
