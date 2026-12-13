// TON-0003: the pointer history's pure rules (src/domain/history.ts), which
// Tonic's version list reads since TON-0007.
import { describe, expect, it } from "vitest";
import { RETENTION_DAYS, historyText, moveHistory, parseHistory, planPrune, reconcileHistory } from "../src/domain/history.ts";
import type { ProfileVersion } from "../src/domain/profile.ts";

const V1 = `${"A".repeat(42)}A` as ProfileVersion;
const V2 = `${"B".repeat(42)}A` as ProfileVersion;
const V3 = `${"C".repeat(42)}A` as ProfileVersion;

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
