// TON-0003: the publish command's pure decisions, one case per outcome
// (scripts/lib/plan.ts, scripts/lib/history.ts). No IO: a snapshot of the
// target goes in, a refusal or an ordered list of writes comes out.
import { describe, expect, it } from "vitest";
import type { ProfileVersion } from "../../src/domain/profile.ts";
import { RETENTION_DAYS, historyText, moveHistory, parseHistory, planPrune, reconcileHistory } from "../../scripts/lib/history.ts";
import { type PointerState, type StoredState, planPublish, planRollback, planRotateKey, planWithdraw } from "../../scripts/lib/plan.ts";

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
    const p = planPublish({ environment: "staging", version: V1, kid: KID, current: none, stored: missing });
    expect(p).toEqual({ ok: true, steps: [{ op: "put-version", version: V1 }, { op: "put-pointer", version: V1 }], notes: [] });
  });

  it("given the document already current and stored under the run's key, when it is published again, then nothing is written", () => {
    const p = planPublish({ environment: "staging", version: V1, kid: KID, current: valid(V1), stored: stored() });
    expect(p).toEqual({ ok: true, steps: [], notes: [] });
  });

  it("given a run interrupted after the version write, when it runs again, then only the pointer is written", () => {
    const p = planPublish({ environment: "staging", version: V2, kid: KID, current: valid(V1), stored: stored() });
    expect(p).toEqual({ ok: true, steps: [{ op: "put-pointer", version: V2 }], notes: [] });
  });

  it("given the pointer current but its version missing from storage, when published again, then the version is written back and the pointer is left alone", () => {
    const p = planPublish({ environment: "staging", version: V1, kid: KID, current: valid(V1), stored: missing });
    expect(p).toEqual({ ok: true, steps: [{ op: "put-version", version: V1 }], notes: [] });
  });

  it("given the stored version signed by a retired key, when it is published, then it is written again under the run's key", () => {
    const p = planPublish({ environment: "staging", version: V1, kid: KID, current: valid(V1, OLD), stored: stored(OLD) });
    expect(p.ok && p.steps).toEqual([{ op: "put-version", version: V1 }, { op: "put-pointer", version: V1 }]);
  });

  it("given a current pointer that doesn't verify, when a version is published, then the plan says it replaces that pointer", () => {
    const p = planPublish({ environment: "production", version: V1, kid: KID, current: { kind: "unverified", rule: "signature", version: V3 }, stored: missing, staging: valid(V1) });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.steps).toEqual([{ op: "put-version", version: V1 }, { op: "put-pointer", version: V1 }]);
    expect(p.notes.join("\n")).toMatch(/replacing current pointer: it doesn't verify under production's keys \(signature\)/);
  });

  it("given a stored copy of the version that doesn't verify, when it is published, then the plan says it replaces it", () => {
    const p = planPublish({ environment: "staging", version: V1, kid: KID, current: none, stored: { kind: "unverified", rule: "version:signature" } });
    expect(p.ok && p.notes.join("\n")).toMatch(/replacing stored version .*version:signature/);
  });

  it("given a version that is not current on staging, when it is published to production, then it is refused; the same version is accepted", () => {
    const refused = planPublish({ environment: "production", version: V2, kid: KID, current: none, stored: missing, staging: valid(V1) });
    expect(refused).toMatchObject({ ok: false, refusal: "not-staging-current" });
    const accepted = planPublish({ environment: "production", version: V1, kid: KID, current: none, stored: missing, staging: valid(V1) });
    expect(accepted.ok).toBe(true);
  });

  it("security: given a production publish, when staging's pointer is missing or doesn't verify, then it is refused", () => {
    for (const staging of [none, { kind: "unverified", rule: "pointer:signature", version: V1 } as PointerState, undefined]) {
      const p = planPublish({ environment: "production", version: V1, kid: KID, current: none, stored: missing, ...(staging ? { staging } : {}) });
      expect(p).toMatchObject({ ok: false, refusal: "not-staging-current" });
    }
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

describe("rotate-key", () => {
  it("given the current version and pointer signed with the previous key, when rotated, then both are re-signed with the run's key", () => {
    expect(planRotateKey({ kid: KID, current: valid(V1, OLD), stored: stored(OLD) })).toEqual({
      ok: true,
      steps: [{ op: "put-version", version: V1 }, { op: "put-pointer", version: V1 }],
      notes: [],
    });
  });

  it("given both already carry the run's key id, when rotated, then nothing is written", () => {
    expect(planRotateKey({ kid: KID, current: valid(V1), stored: stored() })).toEqual({ ok: true, steps: [], notes: [] });
  });

  it("security: given a current pointer or version that doesn't verify, when rotated, then nothing is re-signed", () => {
    expect(planRotateKey({ kid: KID, current: { kind: "unverified", rule: "pointer:unknown-kid", version: V1 }, stored: stored(OLD) })).toMatchObject({ ok: false, refusal: "current-unverified" });
    expect(planRotateKey({ kid: KID, current: valid(V1, OLD), stored: { kind: "unverified", rule: "version:signature" } })).toMatchObject({ ok: false, refusal: "current-unverified" });
    expect(planRotateKey({ kid: KID, current: none, stored: missing })).toMatchObject({ ok: false, refusal: "no-current" });
  });
});

describe("pointer history", () => {
  const T0 = "2026-01-01T00:00:00.000Z";
  const T1 = "2026-02-01T00:00:00.000Z";
  const NOW = "2026-12-09T10:00:00.000Z";

  it("records when each version stopped being current", () => {
    const a = moveHistory([], V1, T0);
    const b = moveHistory(a, V2, T1);
    expect(b).toEqual([
      { version: V1, from: T0, until: T1 },
      { version: V2, from: T1, until: null },
    ]);
    expect(parseHistory(historyText(b))).toEqual({ rows: b, readable: true });
  });

  it("given a history that disagrees with the pointer (an interrupted run), when reconciled, then it heals and counts the repairs", () => {
    const rows = [{ version: V1, from: T0, until: null }];
    const r = reconcileHistory(rows, V2, [V1, V2], NOW);
    expect(r.rows).toEqual([
      { version: V1, from: T0, until: NOW },
      { version: V2, from: NOW, until: null },
    ]);
    expect(r.repaired).toBe(2);
  });

  it("given a stored version history doesn't know (a race loser), when reconciled, then it is entered as not current from now", () => {
    const r = reconcileHistory([{ version: V1, from: T0, until: null }], V1, [V1, V3], NOW);
    expect(r.rows).toContainEqual({ version: V3, from: NOW, until: NOW });
    expect(r.repaired).toBe(1);
  });

  it("given a history that agrees, when reconciled, then nothing is repaired", () => {
    const rows = moveHistory(moveHistory([], V1, T0), V2, T1);
    expect(reconcileHistory(rows, V2, [V1, V2], NOW)).toEqual({ rows, repaired: 0 });
  });

  it("given an unreadable history, when read, then it is treated as empty and marked unreadable", () => {
    expect(parseHistory("{not json")).toEqual({ rows: [], readable: false });
    expect(parseHistory(null)).toEqual({ rows: [], readable: true });
  });

  it("prunes versions that stopped being current the retention period ago or more, at exactly the boundary, and never the current one", () => {
    expect(RETENTION_DAYS).toBe(90);
    const now = new Date("2026-12-09T10:00:00.000Z");
    const ago = (days: number, ms = 0) => new Date(now.getTime() - days * 86_400_000 + ms).toISOString();
    const rows = [
      { version: V1, from: T0, until: ago(90) },
      { version: V2, from: T0, until: ago(90, 1) },
      { version: V3, from: ago(90), until: null },
    ];
    expect(planPrune(rows, V3, [V1, V2, V3], now.toISOString())).toEqual([V1]);
    expect(planPrune([{ version: V1, from: T0, until: ago(400) }], V1, [V1], now.toISOString())).toEqual([]);
  });

  it("never prunes a version that history lists but storage no longer has", () => {
    expect(planPrune([{ version: V1, from: T0, until: T0 }], V2, [V2], NOW)).toEqual([]);
  });
});
