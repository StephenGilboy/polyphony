// FER-0005 PR 2 (D-325): the Grants page's storage on real local D1 with
// Fermata's migrations applied. A Sign-in link has one purpose: the request
// table that holds its row. Both kinds share one per-address budget. A
// Grants link is consumed only from the browser that asked. Grants
// sessions keep only a keyed hash, never change, and read as none once
// their absolute life is over. revoked_by_owner is an end entry like the
// other two.
import { describe, expect, it } from "vitest";
import { makeAuditEntry } from "../../src/domain/audit/audit.ts";
import {
  appendAudit,
  consumeGrantsLinkFrom,
  consumeSignInLinkFrom,
  deleteGrantsSession,
  grantEnded,
  insertGrantsLinkUnderLimit,
  insertGrantsSession,
  insertSignInLinkRequest,
  insertSignInLinkUnderLimit,
  ownerVerifiedSession,
  readGrantsSession,
  readSignInLink,
  recordGranted,
} from "../../src/shell/storage/index.ts";
import { CLIENT, SCOPES, db, email, freshStorePerTest, refusal, rows, subjectId, tokenHash } from "./fixtures.ts";

freshStorePerTest();

const VISITOR = subjectId("Visitor");
const T = 2_000_000_000;
const BROWSER = "b".repeat(64);
const OTHER_BROWSER = "c".repeat(64);
const link = (n: number, who = "visitor", createdAt = T) => ({ tokenHash: tokenHash(n), email: email(who), createdAt });
const limit = { count: 3, since: T - 3600 };

async function value<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`storage refused: ${r.error.code}`);
  return r.value;
}

describe("given Sign-in links of both purposes (D-325)", () => {
  it("then a Grants link reads as purpose grants, an authorize link as authorize, and a link with no request as null", async () => {
    expect(await value(insertGrantsLinkUnderLimit(db, link(1), BROWSER, limit))).toBe(true);
    await value(insertSignInLinkRequest(db, link(2), { authQuery: "client_id=c", browserHash: BROWSER }));
    await db.prepare("INSERT INTO sign_in_links (token_hash, email, created_at) VALUES (?1, ?2, ?3)").bind(tokenHash(3), email("visitor"), T).run();
    expect((await value(readSignInLink(db, tokenHash(1))))?.purpose).toBe("grants");
    expect((await value(readSignInLink(db, tokenHash(1))))?.grantsBrowserHash).toBe(BROWSER);
    expect((await value(readSignInLink(db, tokenHash(2))))?.purpose).toBe("authorize");
    expect((await value(readSignInLink(db, tokenHash(3))))?.purpose).toBeNull();
  });

  it("then both kinds count toward one budget per address", async () => {
    expect(await value(insertGrantsLinkUnderLimit(db, link(1), BROWSER, limit))).toBe(true);
    expect(await value(insertSignInLinkUnderLimit(db, link(2), { authQuery: "client_id=c", browserHash: BROWSER }, limit))).toBe(true);
    expect(await value(insertGrantsLinkUnderLimit(db, link(3), BROWSER, limit))).toBe(true);
    expect(await value(insertGrantsLinkUnderLimit(db, link(4), BROWSER, limit))).toBe(false);
    expect(await value(insertSignInLinkUnderLimit(db, link(5), { authQuery: "client_id=c", browserHash: BROWSER }, limit))).toBe(false);
    expect(await value(insertGrantsLinkUnderLimit(db, link(6, "someone-else"), BROWSER, limit))).toBe(true);
    expect(await rows("grants_link_requests")).toHaveLength(3);
  });

  it("then a Grants link is consumed once, and only with the asking browser's hash", async () => {
    await value(insertGrantsLinkUnderLimit(db, link(1), BROWSER, limit));
    expect(await value(consumeGrantsLinkFrom(db, tokenHash(1), OTHER_BROWSER, T + 1))).toBeNull();
    expect(await value(consumeGrantsLinkFrom(db, tokenHash(1), BROWSER, T + 1))).toEqual({ email: email("visitor"), createdAt: T });
    expect(await value(consumeGrantsLinkFrom(db, tokenHash(1), BROWSER, T + 2))).toBeNull();
  });
});

describe("security: given a link of one purpose used as the other (D-325)", () => {
  it("then storage refuses a second request row of the other kind for the same token, both ways", async () => {
    await value(insertGrantsLinkUnderLimit(db, link(1), BROWSER, limit));
    expect(String(await refusal(() => db.prepare("INSERT INTO sign_in_link_requests (token_hash, auth_query, browser_hash) VALUES (?1, 'client_id=c', ?2)").bind(tokenHash(1), BROWSER).run()))).toMatch(/one purpose/);
    await value(insertSignInLinkRequest(db, link(2), { authQuery: "client_id=c", browserHash: BROWSER }));
    expect(String(await refusal(() => db.prepare("INSERT INTO grants_link_requests (token_hash, browser_hash) VALUES (?1, ?2)").bind(tokenHash(2), BROWSER).run()))).toMatch(/one purpose/);
  });

  it("then an authorize link isn't consumed as a Grants link, nor a Grants link as an authorize link", async () => {
    await value(insertSignInLinkRequest(db, link(1), { authQuery: "client_id=c", browserHash: BROWSER }));
    await value(insertGrantsLinkUnderLimit(db, link(2), BROWSER, limit));
    expect(await value(consumeGrantsLinkFrom(db, tokenHash(1), BROWSER, T + 1))).toBeNull();
    expect(await value(consumeSignInLinkFrom(db, tokenHash(2), BROWSER, T + 1))).toBeNull();
    expect((await rows("sign_in_links")).map((r) => r.used_at)).toEqual([null, null]);
  });

  it("then a Grants link request needs its link, is made once, never changes, and goes with its link", async () => {
    expect(String(await refusal(() => db.prepare("INSERT INTO grants_link_requests (token_hash, browser_hash) VALUES (?1, ?2)").bind(tokenHash(9), BROWSER).run()))).toMatch(/needs its link/);
    await value(insertGrantsLinkUnderLimit(db, link(1), BROWSER, limit));
    expect(String(await refusal(() => db.prepare("INSERT INTO grants_link_requests (token_hash, browser_hash) VALUES (?1, ?2)").bind(tokenHash(1), OTHER_BROWSER).run()))).toMatch(/needs its link/);
    expect(String(await refusal(() => db.prepare("UPDATE grants_link_requests SET browser_hash = ?1").bind(OTHER_BROWSER).run()))).toMatch(/fixed/);
    await db.prepare("DELETE FROM sign_in_links WHERE token_hash = ?1").bind(tokenHash(1)).run();
    expect(await rows("grants_link_requests")).toEqual([]);
  });
});

describe("given Grants sessions (D-325)", () => {
  const session = (n: number, createdAt = T) => ({ sessionHash: tokenHash(n), subjectId: VISITOR, createdAt });

  it("then a session reads back with its Subject, start and no Owner step while live, and as none at and after its end", async () => {
    await value(insertGrantsSession(db, session(1)));
    expect(await value(readGrantsSession(db, tokenHash(1), T + 899, 900))).toEqual({ subjectId: VISITOR, createdAt: T, ownerVerified: false });
    expect(await value(readGrantsSession(db, tokenHash(1), T + 900, 900))).toBeNull();
    expect(await value(readGrantsSession(db, tokenHash(1), T - 1, 900))).toBeNull();
    expect(await value(readGrantsSession(db, tokenHash(2), T, 900))).toBeNull();
  });

  it("then sign-out deletes it, and it reads as none", async () => {
    await value(insertGrantsSession(db, session(1)));
    await value(deleteGrantsSession(db, tokenHash(1)));
    expect(await value(readGrantsSession(db, tokenHash(1), T + 1, 900))).toBeNull();
    expect(await rows("grants_sessions")).toEqual([]);
  });

  it("then the table keeps only the hash, the Subject, the start and the Owner step", async () => {
    const cols = (await db.prepare("SELECT name FROM pragma_table_info('grants_sessions')").all<{ name: string }>()).results.map((c) => c.name);
    expect(cols.sort()).toEqual(["created_at", "owner_verified", "session_hash", "subject_id"]);
  });
});

describe("security: given a Grants session row", () => {
  it("then no row ever changes, so nothing can extend a session or mark an Owner step on it", async () => {
    await value(insertGrantsSession(db, { sessionHash: tokenHash(1), subjectId: VISITOR, createdAt: T }));
    for (const sql of ["UPDATE grants_sessions SET created_at = created_at + 600", "UPDATE grants_sessions SET owner_verified = 1", "UPDATE grants_sessions SET subject_id = subject_id"]) {
      expect(String(await refusal(() => db.prepare(sql).run())), sql).toMatch(/fixed/);
    }
  });

  it("then storage refuses a hash, Subject or Owner step that isn't well formed", async () => {
    for (const [hash, subject, verified] of [
      ["not-hex", VISITOR, 0],
      [tokenHash(1), "short", 0],
      [tokenHash(1), VISITOR, 2],
    ] as const) {
      await refusal(() => db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, ?4)").bind(hash, subject, T, verified).run());
    }
    expect(await rows("grants_sessions")).toEqual([]);
  });
});

describe("security: given the statements that replace a Grants session at a code (D-326, FER-0013)", () => {
  it.each([
    [0, "unverified", true],
    [0, "verified", false],
    [1, "verified", true],
    [1, "unverified", false],
  ] as const)("when the row's owner_verified is %i and the caller replaces an %s one, then it is replaced: %s", async (verified, from, replaced) => {
    await db.prepare("INSERT INTO grants_sessions (session_hash, subject_id, created_at, owner_verified) VALUES (?1, ?2, ?3, ?4)").bind(tokenHash(1), VISITOR, T, verified).run();
    await db.batch([...(ownerVerifiedSession(db, tokenHash(1), tokenHash(2), from) ?? [])]);
    expect(await rows("grants_sessions")).toEqual([{ session_hash: tokenHash(replaced ? 2 : 1), subject_id: VISITOR, created_at: T, owner_verified: replaced ? 1 : verified }]);
  });
});

describe("given a Grant revoked by the Owner (D-326)", () => {
  const entry = (event: string) => {
    const r = makeAuditEntry({ event, subjectId: VISITOR, grantId: "grant-a", client: CLIENT, scopes: SCOPES });
    if (!r.ok) throw new Error("fixture");
    return r.value;
  };

  it("then revoked_by_owner is its end: the Grant reads as ended and a second end entry is already recorded", async () => {
    await value(recordGranted(db, entry("granted"), 0));
    expect(await value(grantEnded(db, "grant-a"))).toBe(false);
    await value(appendAudit(db, entry("revoked_by_owner")));
    expect(await value(grantEnded(db, "grant-a"))).toBe(true);
    for (const event of ["revoked", "expired", "revoked_by_owner"]) expect(await appendAudit(db, entry(event))).toEqual({ ok: false, error: { code: "already_recorded" } });
  });
});
