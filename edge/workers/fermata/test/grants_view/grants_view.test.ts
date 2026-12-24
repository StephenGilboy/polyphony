// FER-0005 PR 1: the Grants page's pure rules (D-255, D-325). What each
// Grant shows and how it ended, which records prove expiry, the revoke and
// Open forms, the Grants session's cookie and absolute life, and when a
// status may name a client. Storage and routes come in PRs 2 and 3.
import { describe, expect, it } from "vitest";
import { AUDIT_EVENTS, END_EVENTS, type StoredAuditEntry, makeAuditEntry } from "../../src/domain/audit/audit.ts";
import { RECORD_GRACE_SECONDS } from "../../src/domain/oauth/grant.ts";
import {
  FORGET_FORM_MAX,
  GRANTS_COOKIE,
  GRANTS_FORGET_PATH,
  GRANTS_LIST_MAX,
  type LibraryGrant,
  REVOKE_FORM_MAX,
  grantsSessionClear,
  grantsSessionCookie,
  grantsSessionHashInput,
  grantsSessionIdOf,
  grantsSessionLive,
  grantsStatus,
  grantsView,
  forgetConfirmedOf,
  forgetStatus,
  openDecisionOf,
  revokeFormOf,
} from "../../src/domain/grants_view/grants_view.ts";

const fixtureId = (tag: string) => `Fixture${tag}`.padEnd(43, "_").slice(0, 43);
const VISITOR = fixtureId("Visitor");
const OTHER = fixtureId("Other");
const NOW = 1_800_000_000;
const DAY = 86_400;
const client = { id: "client-1", name: "Fixture Client" };

let nextId = 1;
function entry(event: string, grantId: string, at: number, subjectId = VISITOR, name = client.name): StoredAuditEntry {
  const made = makeAuditEntry({ event, subjectId, grantId, client: { id: client.id, name }, scopes: "echo:read" });
  if (!made.ok) throw new Error(`fixture entry refused: ${made.error.field}`);
  nextId += 1;
  return { ...made.value, id: nextId, at };
}

/** A library record for a Grant that expires at `grantExpiry` (the record lives the grace past it). */
function record(id: string, grantExpiry: number, createdAt = NOW - DAY, userId = VISITOR): LibraryGrant {
  return { id, clientId: client.id, userId, scope: ["echo:read", "tonic:read"], createdAt, expiresAt: grantExpiry + RECORD_GRACE_SECONDS };
}

const base = { subjectId: VISITOR, records: [], more: false, entries: [], lastUsed: new Map<string, number | null>(), now: NOW };

describe("given a Visitor's Grants, when the view is made (acceptance 1 and 4)", () => {
  it("then a Grant made under a name nobody can see is called an unnamed app, and any other keeps its name", () => {
    const v = grantsView({ ...base, records: [record("g1", NOW + DAY), record("g2", NOW + DAY)], entries: [entry("granted", "g1", NOW - 2, VISITOR, " \u2800"), entry("granted", "g2", NOW - 3, VISITOR, "Known App")] });
    expect(v.rows.map((r) => [r.client, r.state])).toEqual([
      ["Unnamed app", "active"],
      ["Known App", "active"],
    ]);
  });

  // PR 1 review, note 1: these two killed mutants survived before.
  it("security: then a record held for another Subject never shows as this Subject's, and never proves expiry", () => {
    const v = grantsView({ ...base, records: [record("g1", NOW + DAY, NOW - DAY, OTHER), record("g2", NOW - 1, NOW - DAY, OTHER)], entries: [entry("granted", "g1", NOW - DAY), entry("granted", "g2", NOW - DAY)] });
    expect(v.rows.map((r) => [r.grantId, r.state])).toEqual([
      ["g1", "ended"],
      ["g2", "ended"],
    ]);
    expect(v.expiredProofs).toEqual([]);
  });

  it("then a record past its Grant's expiry proves nothing when an end entry already says how the Grant ended", () => {
    const v = grantsView({ ...base, records: [record("g1", NOW - 1)], entries: [entry("granted", "g1", NOW - DAY), entry("revoked", "g1", NOW - 10)] });
    expect(v.rows.map((r) => r.state)).toEqual(["revoked"]);
    expect(v.expiredProofs).toEqual([]);
  });

  it("then a live record with its granted entry is active, with its client, Scopes, times and last use", () => {
    const v = grantsView({ ...base, records: [record("g1", NOW + DAY)], entries: [entry("granted", "g1", NOW - DAY)], lastUsed: new Map([["g1", NOW - 60]]) });
    expect(v.rows).toEqual([
      { grantId: "g1", client: "Fixture Client", scopes: ["echo:read", "tonic:read"], grantedAt: NOW - DAY, expiresAt: NOW + DAY, lastUsedAt: NOW - 60, state: "active", endedAt: null },
    ]);
    expect(v.expiredProofs).toEqual([]);
  });

  it("then a Grant with no last-used row, or one never used, reads as never used", () => {
    const v = grantsView({ ...base, records: [record("g1", NOW + DAY), record("g2", NOW + DAY)], entries: [entry("granted", "g1", NOW - 10), entry("granted", "g2", NOW - 20)], lastUsed: new Map([["g2", null]]) });
    expect(v.rows.map((r) => r.lastUsedAt)).toEqual([null, null]);
  });

  it("then an end entry says how the Grant ended, even if the library still holds its record (D-255)", () => {
    const v = grantsView({
      ...base,
      records: [record("g1", NOW + DAY)],
      entries: [entry("granted", "g1", NOW - 3 * DAY), entry("revoked", "g1", NOW - 100), entry("granted", "g2", NOW - 2 * DAY), entry("revoked_by_owner", "g2", NOW - 200), entry("granted", "g3", NOW - DAY), entry("expired", "g3", NOW - 300)],
    });
    expect(v.rows.map((r) => [r.grantId, r.state, r.endedAt])).toEqual([
      ["g3", "expired", NOW - 300],
      ["g2", "revoked_by_owner", NOW - 200],
      ["g1", "revoked", NOW - 100],
    ]);
    expect(v.rows.find((r) => r.grantId === "g1")?.expiresAt).toBe(NOW + DAY);
    expect(v.expiredProofs).toEqual([]);
  });

  it("then a granted entry with no record and no end entry is a neutral Ended, never inferred as revoked or expired", () => {
    const v = grantsView({ ...base, entries: [entry("granted", "g1", NOW - DAY)] });
    expect(v.rows).toEqual([{ grantId: "g1", client: "Fixture Client", scopes: ["echo:read"], grantedAt: NOW - DAY, expiresAt: null, lastUsedAt: null, state: "ended", endedAt: null }]);
  });

  it("then a record read at or past its Grant's expiry shows Expired and is the proof the shell writes, but not a second before", () => {
    const entries = [entry("granted", "g1", NOW - DAY), entry("granted", "g2", NOW - DAY)];
    const v = grantsView({ ...base, records: [record("g1", NOW), record("g2", NOW + 1)], entries });
    expect(v.rows.map((r) => [r.grantId, r.state])).toEqual([
      ["g2", "active"],
      ["g1", "expired"],
    ]);
    expect(v.expiredProofs).toEqual(["g1"]);
  });

  it("then a record with no granted entry (a code never exchanged) is not a Grant and isn't listed", () => {
    expect(grantsView({ ...base, records: [record("g1", NOW + DAY)] }).rows).toEqual([]);
  });

  it("then active Grants come first, then the rest newest first", () => {
    const v = grantsView({
      ...base,
      records: [record("a-old", NOW + DAY), record("a-new", NOW + DAY)],
      entries: [entry("granted", "a-old", NOW - 9 * DAY), entry("granted", "e-new", NOW - DAY), entry("granted", "a-new", NOW - 2 * DAY), entry("granted", "e-old", NOW - 8 * DAY)],
    });
    expect(v.rows.map((r) => r.grantId)).toEqual(["a-new", "a-old", "e-new", "e-old"]);
  });

  it("then the library's more flag passes through, and the page lists at most the library's first page", () => {
    expect(GRANTS_LIST_MAX).toBe(100);
    expect(grantsView({ ...base, more: true }).more).toBe(true);
  });
});

describe("security: given records or entries of another Subject (acceptance 1, security 4)", () => {
  it("then none of them is listed or proven expired", () => {
    const v = grantsView({ ...base, records: [record("g9", NOW - 1, NOW - DAY, OTHER)], entries: [entry("granted", "g9", NOW - DAY, OTHER), entry("granted", "g8", NOW - DAY, OTHER)] });
    expect(v.rows).toEqual([]);
    expect(v.expiredProofs).toEqual([]);
  });
});

describe("given the new audit events (D-325, D-326); the new proofs are in test/oauth/domain.test.ts", () => {
  it("then the closed list has grants_session_started and revoked_by_owner, and the end events are revoked, revoked_by_owner and expired", () => {
    expect(AUDIT_EVENTS).toContain("grants_session_started");
    expect(AUDIT_EVENTS).toContain("revoked_by_owner");
    expect([...END_EVENTS].sort()).toEqual(["expired", "revoked", "revoked_by_owner"]);
  });

  it("then grants_session_started holds the Subject only, and revoked_by_owner needs its Grant, client and Scopes", () => {
    const started = makeAuditEntry({ event: "grants_session_started", subjectId: VISITOR });
    expect(started).toEqual({ ok: true, value: { event: "grants_session_started", subjectId: VISITOR, grantId: null, client: null, scopes: null } });
    expect(makeAuditEntry({ event: "revoked_by_owner", subjectId: VISITOR, client, scopes: "echo:read" })).toEqual({ ok: false, error: { code: "missing_field", field: "grant_id" } });
    expect(makeAuditEntry({ event: "revoked_by_owner", subjectId: VISITOR, grantId: "g1", scopes: "echo:read" })).toEqual({ ok: false, error: { code: "missing_field", field: "client_id" } });
  });
});

describe("given a revoke form (security 1 and 2)", () => {
  it("then exactly one well-shaped Grant id and the confirmation are accepted", () => {
    expect(revokeFormOf("grant=g1&confirm=yes")).toEqual({ grantId: "g1" });
    expect(revokeFormOf("confirm=yes&grant=Ab_-9")).toEqual({ grantId: "Ab_-9" });
  });

  it("then a missing or unticked confirmation, a repeated or malformed id, any other field or an oversized body is refused", () => {
    for (const bad of [
      "grant=g1",
      "grant=g1&confirm=no",
      "grant=g1&confirm=yes&confirm=yes",
      "grant=g1&grant=g2&confirm=yes",
      "grant=&confirm=yes",
      "grant=g%3B1&confirm=yes",
      `grant=${"a".repeat(65)}&confirm=yes`,
      "grant=g1&confirm=yes&subject=x",
      `grant=g1&confirm=yes&pad=${"a".repeat(REVOKE_FORM_MAX)}`,
      "",
    ]) {
      expect(revokeFormOf(bad)).toBeNull();
    }
    expect(REVOKE_FORM_MAX).toBe(1024);
  });
});

describe("given a link's form (purpose binding, D-325)", () => {
  it("then only exactly one decision=open is an Open, so approve, deny and anything else start nothing", () => {
    expect(openDecisionOf("decision=open")).toBe(true);
    for (const bad of ["decision=approve", "decision=deny", "decision=open&decision=open", "decision=Open", "", "open=yes"]) expect(openDecisionOf(bad)).toBe(false);
  });
});

describe("security: given the Grants session cookie (security 3, D-325)", () => {
  const id = `${"A".repeat(42)}w`;

  it("then it is host-only, Secure, HttpOnly, SameSite=Strict on Path=/, for the Sign-in link's lifetime, and sign-out clears it", () => {
    expect(GRANTS_COOKIE).toBe("__Host-fermata-grants");
    expect(grantsSessionCookie(id, 900)).toBe(`__Host-fermata-grants=${id}; Max-Age=900; Secure; HttpOnly; SameSite=Strict; Path=/`);
    expect(grantsSessionClear()).toBe("__Host-fermata-grants=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/");
  });

  it("then only exactly one well-formed id is read, never the sign-in cookie's", () => {
    expect(grantsSessionIdOf(`a=b; __Host-fermata-grants=${id}`)).toBe(id);
    for (const bad of [null, "", `__Host-fermata-sign-in=${id}`, `__Host-fermata-grants=${id}; __Host-fermata-grants=${id}`, `__Host-fermata-grants=${id}x`, "__Host-fermata-grants=short"]) {
      expect(grantsSessionIdOf(bad)).toBeNull();
    }
  });

  it("then a session lives from its start until exactly the Sign-in link's lifetime after, and never before its start", () => {
    expect(grantsSessionLive(NOW, NOW, 900)).toBe(true);
    expect(grantsSessionLive(NOW, NOW + 899, 900)).toBe(true);
    expect(grantsSessionLive(NOW, NOW + 900, 900)).toBe(false);
    expect(grantsSessionLive(NOW, NOW - 1, 900)).toBe(false);
  });

  it("then the stored hash's input is domain-separated from links and browsers", () => {
    expect(grantsSessionHashInput(id)).toBe(`grants-session:${id}`);
  });
});

describe("security: given a status in the page's query (spoofed links)", () => {
  const view = grantsView({
    ...base,
    records: [record("live", NOW + DAY)],
    entries: [entry("granted", "live", NOW - DAY), entry("granted", "gone", NOW - DAY, VISITOR, "Revoked Client"), entry("revoked", "gone", NOW - 5, VISITOR, "Revoked Client"), entry("granted", "old", NOW - DAY), entry("expired", "old", NOW - 5)],
  });

  it("then revoked= names the client only for the session Subject's own revoked Grant", () => {
    expect(grantsStatus(new URLSearchParams("revoked=gone"), view)).toEqual({ kind: "revoked", client: "Revoked Client" });
  });

  it("then an active, expired, unknown, another Subject's or repeated id shows no status", () => {
    for (const q of ["revoked=live", "revoked=old", "revoked=made-up", "revoked=gone&revoked=gone", "revoked="]) expect(grantsStatus(new URLSearchParams(q), view)).toBeNull();
  });

  it("then for the verified Owner, revoked= also names another Subject's Grant the Owner revoked, with that Subject's email (FER-0005 PR 4b)", () => {
    const theirs = grantsView({ ...base, subjectId: OTHER, entries: [entry("granted", "owned", NOW - DAY, OTHER, "Their Client"), entry("revoked_by_owner", "owned", NOW - 5, OTHER, "Their Client"), entry("granted", "still", NOW - DAY, OTHER)], records: [record("still", NOW + DAY, NOW - DAY, OTHER)] });
    const others = [{ email: "other@example.test", rows: theirs.rows, more: false }];
    expect(grantsStatus(new URLSearchParams("revoked=owned"), view, others)).toEqual({ kind: "revoked", client: "Their Client", email: "other@example.test" });
    expect(grantsStatus(new URLSearchParams("revoked=gone"), view, others)).toEqual({ kind: "revoked", client: "Revoked Client" });
    for (const q of ["revoked=still", "revoked=made-up"]) expect(grantsStatus(new URLSearchParams(q), view, others)).toBeNull();
    expect(grantsStatus(new URLSearchParams("revoked=owned"), view)).toBeNull();
  });

  it("then result=nothing and result=failed show their fixed words, and nothing else does", () => {
    expect(grantsStatus(new URLSearchParams("result=nothing"), view)).toEqual({ kind: "nothing" });
    expect(grantsStatus(new URLSearchParams("result=failed"), view)).toEqual({ kind: "failed" });
    for (const q of ["", "result=other", "result=nothing&result=nothing", "revoked=gone&result=failed"]) expect(grantsStatus(new URLSearchParams(q), view)).toBeNull();
  });
});

// FER-0010 PR 3: Forget me's form, its statuses and its Audit event.
describe("given a Forget me form (security: only a ticked confirmation erases)", () => {
  it("then exactly one confirm=yes is accepted, at /oauth/grants/forget", () => {
    expect(GRANTS_FORGET_PATH).toBe("/oauth/grants/forget");
    expect(forgetConfirmedOf("confirm=yes")).toBe(true);
  });

  it("then no confirmation, another value, a repeat, any other field (an email or a SubjectId too) or an oversized body is refused", () => {
    for (const bad of ["", "confirm=no", "confirm=", "confirm=yes&confirm=yes", "confirm=yes&email=visitor%40example.test", `confirm=yes&subject=${VISITOR}`, `confirm=yes&pad=${"a".repeat(FORGET_FORM_MAX)}`]) {
      expect(forgetConfirmedOf(bad), bad).toBe(false);
    }
    expect(FORGET_FORM_MAX).toBe(256);
  });
});

describe("given a Forget me status in the page's query", () => {
  it("then forget=unconfirmed says nothing was deleted, and forget=owner shows only on the Owner's page", () => {
    expect(forgetStatus(new URLSearchParams("forget=unconfirmed"), false)).toEqual({ kind: "forget", state: "unconfirmed" });
    expect(forgetStatus(new URLSearchParams("forget=unconfirmed"), true)).toEqual({ kind: "forget", state: "unconfirmed" });
    expect(forgetStatus(new URLSearchParams("forget=owner"), true)).toEqual({ kind: "forget", state: "owner" });
    expect(forgetStatus(new URLSearchParams("forget=owner"), false)).toBeNull();
  });

  it("then any other query is no Forget me status", () => {
    for (const q of ["", "forget=", "forget=done", "forget=owner&forget=owner", "forget=unconfirmed&result=failed", "result=nothing"]) expect(forgetStatus(new URLSearchParams(q), true), q).toBeNull();
  });
});

describe("given the forgotten Audit event (FER-0010, D-364)", () => {
  it("then it holds the SubjectId only: no Grant, client or Scopes", () => {
    expect(AUDIT_EVENTS).toContain("forgotten");
    expect(makeAuditEntry({ event: "forgotten", subjectId: VISITOR })).toEqual({ ok: true, value: { event: "forgotten", subjectId: VISITOR, grantId: null, client: null, scopes: null } });
    expect(END_EVENTS).not.toContain("forgotten");
  });
});
