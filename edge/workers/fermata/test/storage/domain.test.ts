// FER-0002, the pure part: Subjects and Audit entries as immutable values,
// the closed list of event names and the fields each needs, refusals by
// field name that never echo what was given, and the Audit log's paging.
import { describe, expect, it } from "vitest";
import {
  AUDIT_EVENTS,
  AUDIT_PAGE_MAX,
  type AuditEntry,
  type StoredAuditEntry,
  auditPage,
  grantRowOf,
  makeAuditEntry,
  makeAuditQuery,
} from "../../src/domain/audit/audit.ts";
import { makeSubject } from "../../src/domain/subject/subject.ts";
import { CLIENT, SCOPES, email, subjectId } from "./fixtures.ts";

const VISITOR = subjectId("Visitor");

function made(input: Parameters<typeof makeAuditEntry>[0]): AuditEntry {
  const r = makeAuditEntry(input);
  if (!r.ok) throw new Error(`refused: ${r.error.code} ${r.error.field}`);
  return r.value;
}

describe("given a Subject", () => {
  it("given a normalised email and its SubjectId, when made, then the Subject is a frozen value holding both", () => {
    const r = makeSubject(email("visitor"), VISITOR);
    expect(r).toEqual({ ok: true, value: { subjectId: VISITOR, email: email("visitor") } });
    expect(r.ok && Object.isFrozen(r.value)).toBe(true);
  });

  it("given a SubjectId that is not 43 base64url characters, when made, then it is refused naming subject_id", () => {
    for (const bad of ["", "short", `${VISITOR}x`, `${VISITOR.slice(0, 42)}=`, `${VISITOR.slice(0, 42)} `]) {
      expect(makeSubject(email("visitor"), bad)).toEqual({ ok: false, error: { code: "invalid_field", field: "subject_id" } });
    }
  });

  it("given an empty or oversized email, when made, then it is refused naming email", () => {
    for (const bad of ["", `${"a".repeat(250)}@example.test`]) {
      expect(makeSubject(bad, VISITOR)).toEqual({ ok: false, error: { code: "invalid_field", field: "email" } });
    }
  });
});

describe("given the Audit log's event names", () => {
  it("the closed list is D-26's Grant events, D-34's Owner grant events, D-36's backup code events, D-325/D-326's Grants page events, D-426's Owner session and confirmation, D-441's inbox code and D-37's Lockdown switches", () => {
    expect([...AUDIT_EVENTS].sort()).toEqual(
      [
        "granted",
        "refreshed",
        "revoked",
        "expired",
        "owner_grant_requested",
        "owner_grant_released",
        "owner_grant_denied",
        "owner_grant_expired",
        "owner_totp_failed",
        "owner_backup_code_used",
        "grants_session_started",
        "owner_session_started",
        "owner_confirmed",
        "owner_authenticator_asked",
        "owner_backup_set_asked",
        "owner_inbox_code_failed",
        "owner_inbox_code_used",
        "revoked_by_owner",
        "owner_view_verified",
        "owner_view_denied",
        "owner_backup_set_made",
        "owner_totp_enrolled",
        "owner_sessions_ended",
        "lockdown_on",
        "lockdown_off",
        "forgotten",
      ].sort(),
    );
  });

  it("given a name not on the list, when an entry is made, then it is refused naming event", () => {
    for (const bad of ["", "Granted", "deleted", "granted ", "owner_grant_requested\n"]) {
      expect(makeAuditEntry({ event: bad, subjectId: VISITOR })).toEqual({ ok: false, error: { code: "unknown_event", field: "event" } });
    }
  });

  it("given a Grant event, when made without its Grant id, client or Scopes, then it is refused naming the missing field", () => {
    for (const event of ["granted", "refreshed", "revoked", "expired", "owner_grant_released", "revoked_by_owner"]) {
      expect(makeAuditEntry({ event, subjectId: VISITOR, client: CLIENT, scopes: SCOPES })).toEqual({ ok: false, error: { code: "missing_field", field: "grant_id" } });
      expect(makeAuditEntry({ event, subjectId: VISITOR, grantId: "g1", scopes: SCOPES })).toEqual({ ok: false, error: { code: "missing_field", field: "client_id" } });
      expect(makeAuditEntry({ event, subjectId: VISITOR, grantId: "g1", client: CLIENT })).toEqual({ ok: false, error: { code: "missing_field", field: "scopes" } });
      expect(made({ event, subjectId: VISITOR, grantId: "g1", client: CLIENT, scopes: SCOPES })).toEqual({
        event,
        subjectId: VISITOR,
        grantId: "g1",
        client: CLIENT,
        scopes: SCOPES,
      });
    }
  });

  it("given a Pending owner grant event, when made, then it needs the client and Scopes but no Grant id (none exists yet)", () => {
    for (const event of ["owner_grant_requested", "owner_grant_denied", "owner_grant_expired"]) {
      expect(made({ event, subjectId: VISITOR, client: CLIENT, scopes: SCOPES })).toEqual({ event, subjectId: VISITOR, grantId: null, client: CLIENT, scopes: SCOPES });
      expect(makeAuditEntry({ event, subjectId: VISITOR, scopes: SCOPES })).toEqual({ ok: false, error: { code: "missing_field", field: "client_id" } });
    }
  });

  it("given a failed code, a used backup code or the Owner's Grants-page step, when made, then only the SubjectId is needed", () => {
    for (const event of ["owner_totp_failed", "owner_backup_code_used", "owner_view_verified", "owner_view_denied", "owner_backup_set_made", "owner_totp_enrolled", "owner_sessions_ended"]) {
      expect(made({ event, subjectId: VISITOR })).toEqual({ event, subjectId: VISITOR, grantId: null, client: null, scopes: null });
    }
  });

  it("given an entry, when made, then it and its client are frozen", () => {
    const e = made({ event: "granted", subjectId: VISITOR, grantId: "g1", client: { ...CLIENT }, scopes: SCOPES });
    expect(Object.isFrozen(e)).toBe(true);
    expect(Object.isFrozen(e.client)).toBe(true);
  });

  it("given a granted entry, when asked for its Grant row, then it has the Grant id and SubjectId; any other event has none", () => {
    expect(grantRowOf(made({ event: "granted", subjectId: VISITOR, grantId: "g1", client: CLIENT, scopes: SCOPES }))).toEqual({ grantId: "g1", subjectId: VISITOR });
    expect(grantRowOf(made({ event: "refreshed", subjectId: VISITOR, grantId: "g1", client: CLIENT, scopes: SCOPES }))).toBeNull();
  });
});

describe("given the Audit log's reads", () => {
  function stored(id: number): StoredAuditEntry {
    return Object.freeze({ id, at: 1_000 + id, event: "granted", subjectId: VISITOR, grantId: `g${id}`, client: CLIENT, scopes: SCOPES });
  }

  it("given rows newest first and one more than the page, when paged, then the page holds the limit and the cursor is its last id", () => {
    const page = auditPage([stored(9), stored(8), stored(7)], 2);
    expect(page.entries.map((e) => e.id)).toEqual([9, 8]);
    expect(page.next).toBe(8);
  });

  it("given no more rows than the page, when paged, then there is no next cursor", () => {
    expect(auditPage([stored(3), stored(2)], 2)).toEqual({ entries: [stored(3), stored(2)], next: null });
    expect(auditPage([], 5)).toEqual({ entries: [], next: null });
  });

  it("given a query, when made, then the page size defaults and is capped by the domain, never by the caller", () => {
    const q = makeAuditQuery({});
    expect(q.ok && q.value.limit).toBeGreaterThan(0);
    expect(q.ok && q.value.limit).toBeLessThanOrEqual(AUDIT_PAGE_MAX);
    const big = makeAuditQuery({ limit: AUDIT_PAGE_MAX * 10 });
    expect(big.ok && big.value.limit).toBe(AUDIT_PAGE_MAX);
    expect(makeAuditQuery({ subjectId: VISITOR, grantId: "g1", before: 10, limit: 3 })).toEqual({
      ok: true,
      value: { subjectId: VISITOR, grantId: "g1", before: 10, limit: 3 },
    });
  });

  it("given a query with a malformed Subject, cursor or size, when made, then it is refused naming the field", () => {
    expect(makeAuditQuery({ subjectId: "nope" })).toEqual({ ok: false, error: { code: "invalid_field", field: "subject_id" } });
    for (const before of [0, -1, 1.5, Number.NaN]) {
      expect(makeAuditQuery({ before })).toEqual({ ok: false, error: { code: "invalid_field", field: "before" } });
    }
    for (const limit of [0, -1, 2.5]) {
      expect(makeAuditQuery({ limit })).toEqual({ ok: false, error: { code: "invalid_field", field: "limit" } });
    }
  });
});

describe("security: what an Audit entry may hold", () => {
  const BAD = [
    ["a control character", "Fixture\u0007Client"],
    ["a newline (log injection)", "Fixture\nevent=revoked"],
    ["DEL", "Fixture\u007fClient"],
    ["a C1 control", "Fixture\u0085Client"],
    ["a bidi override", "Fixture‮Client"],
    ["a bidi isolate", "Fixture⁧Client"],
    ["a zero-width space", "Fixture​Client"],
    ["a byte-order mark", "﻿Fixture"],
    ["a soft hyphen", "Fix­ture"],
    ["a lone surrogate", "Fixture\ud800"],
  ] as const;

  it("given a client name holding control, bidi or invisible characters, when the entry is made, then it is refused naming client_name, never echoing it", () => {
    for (const [what, name] of BAD) {
      const r = makeAuditEntry({ event: "granted", subjectId: VISITOR, grantId: "g1", client: { id: CLIENT.id, name }, scopes: SCOPES });
      expect(r, what).toEqual({ ok: false, error: { code: "invalid_field", field: "client_name" } });
      expect(JSON.stringify(r)).not.toContain(name);
    }
  });

  it("given Scopes holding control, bidi or invisible characters, when the entry is made, then it is refused naming scopes", () => {
    for (const [what, scopes] of BAD) {
      expect(makeAuditEntry({ event: "granted", subjectId: VISITOR, grantId: "g1", client: CLIENT, scopes }), what).toEqual({
        ok: false,
        error: { code: "invalid_field", field: "scopes" },
      });
    }
  });

  it("given a client id or Grant id holding such characters, when the entry is made, then it is refused naming the field", () => {
    expect(makeAuditEntry({ event: "granted", subjectId: VISITOR, grantId: "g‮1", client: CLIENT, scopes: SCOPES })).toEqual({
      ok: false,
      error: { code: "invalid_field", field: "grant_id" },
    });
    expect(makeAuditEntry({ event: "granted", subjectId: VISITOR, grantId: "g1", client: { id: "c\n1", name: CLIENT.name }, scopes: SCOPES })).toEqual({
      ok: false,
      error: { code: "invalid_field", field: "client_id" },
    });
  });

  it("given an oversized client name, Scopes, client id or Grant id, when the entry is made, then it is refused naming the field", () => {
    const base = { event: "granted", subjectId: VISITOR, grantId: "g1", client: CLIENT, scopes: SCOPES };
    expect(makeAuditEntry({ ...base, client: { id: CLIENT.id, name: "n".repeat(201) } })).toEqual({ ok: false, error: { code: "invalid_field", field: "client_name" } });
    expect(makeAuditEntry({ ...base, scopes: "s".repeat(1025) })).toEqual({ ok: false, error: { code: "invalid_field", field: "scopes" } });
    expect(makeAuditEntry({ ...base, client: { id: "c".repeat(129), name: CLIENT.name } })).toEqual({ ok: false, error: { code: "invalid_field", field: "client_id" } });
    expect(makeAuditEntry({ ...base, grantId: "g".repeat(129) })).toEqual({ ok: false, error: { code: "invalid_field", field: "grant_id" } });
    expect(makeAuditEntry({ ...base, client: { id: CLIENT.id, name: "" } })).toEqual({ ok: false, error: { code: "invalid_field", field: "client_name" } });
  });

  it("given an entry whose SubjectId is an email, when made, then it is refused: an entry holds the SubjectId, never the email", () => {
    expect(makeAuditEntry({ event: "owner_totp_failed", subjectId: email("visitor") })).toEqual({ ok: false, error: { code: "invalid_field", field: "subject_id" } });
  });
});
