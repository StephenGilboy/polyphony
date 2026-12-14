// FER-0004's storage additions (D-255): one end entry per Grant, the
// TokenAuthority's one indexed read, and the granted entry end entries copy.
import { describe, expect, it } from "vitest";
import { makeAuditEntry } from "../../src/domain/audit/audit.ts";
import { appendAudit, grantEnded, grantedEntry, recordGranted } from "../../src/shell/storage/index.ts";
import { CLIENT, SCOPES, db, freshStorePerTest, subjectId } from "../storage/fixtures.ts";

freshStorePerTest();

function entry(event: string, grantId: string) {
  const e = makeAuditEntry({ event, subjectId: subjectId("A"), grantId, client: CLIENT, scopes: SCOPES });
  if (!e.ok) throw new Error("entry refused");
  return e.value;
}

describe("one end entry per Grant", () => {
  it("given a Grant's end entry, when a second is appended, then storage answers already recorded and keeps the first", async () => {
    expect((await recordGranted(db, entry("granted", "g1"), 0)).ok).toBe(true);
    expect(await appendAudit(db, entry("revoked", "g1"))).toEqual({ ok: true, value: null });
    expect(await appendAudit(db, entry("expired", "g1"))).toEqual({ ok: false, error: { code: "already_recorded" } });
    expect(await appendAudit(db, entry("revoked", "g1"))).toEqual({ ok: false, error: { code: "already_recorded" } });
    expect(await appendAudit(db, entry("refreshed", "g1"))).toEqual({ ok: true, value: null });
    expect(await grantEnded(db, "g1")).toEqual({ ok: true, value: true });
    expect(await grantEnded(db, "g2")).toEqual({ ok: true, value: false });
  });

  it("answers the granted entry end entries copy, or null for a Grant never granted", async () => {
    await recordGranted(db, entry("granted", "g1"), 0);
    const g = await grantedEntry(db, "g1");
    expect(g.ok && g.value).toMatchObject({ event: "granted", subjectId: subjectId("A"), grantId: "g1", client: { id: CLIENT.id, name: CLIENT.name }, scopes: SCOPES });
    expect(await grantedEntry(db, "nope")).toEqual({ ok: true, value: null });
  });

  it("reads whether a Grant has ended through the one-end index (audit_log_one_end_v2 since FER-0005 counts revoked_by_owner)", async () => {
    const plan = await db
      .prepare("EXPLAIN QUERY PLAN SELECT 1 AS one FROM audit_log WHERE grant_id = ?1 AND event IN ('revoked', 'revoked_by_owner', 'expired') LIMIT 1")
      .bind("g1")
      .all<{ detail: string }>();
    expect(plan.results.map((r) => r.detail).join("\n")).toMatch(/audit_log_one_end_v2/);
  });
});
