// Synthetic storage fixtures (FER-0002): `example.test` addresses and
// SubjectIds that are plainly fixtures, never anyone's. The raw D1 binding
// is for tests only: they issue the SQL an attacker or a stray change
// would, which Fermata's own code never does.
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";
import type { D1Database } from "../../src/shell/storage/d1.ts";

export const db = (env as unknown as { DB: D1Database }).DB;

const migrations = (env as unknown as { TEST_MIGRATIONS: { queries: string[] }[] }).TEST_MIGRATIONS;
const TABLES = ["owner_notices", "owner_notice_mail", "owner_held_requests", "owner_confirmations", "owner_sessions", "sign_in_volume_alert", "owner_totp_enrolments", "lockdown_events", "pending_owner_grant_marks", "retired_refresh_tokens", "owner_backup_codes", "owner_backup_sets", "pending_owner_grants", "owner_totp_state", "owner_code_failures", "owner_alerts", "audit_log", "last_used", "subjects", "grants_sessions", "grants_link_requests", "sign_in_link_requests", "sign_in_links"];

/**
 * Gives every test in the calling file a fresh store. The Workers pool keeps
 * D1 for a whole file, and the Audit log refuses deletes, so the tables are
 * dropped (their triggers and indexes with them) and the migrations'
 * statements run again. Test code only: Fermata's own code never issues DDL.
 */
export function freshStorePerTest(): void {
  beforeEach(async () => {
    await db.batch(TABLES.map((t) => db.prepare(`DROP TABLE IF EXISTS ${t}`)));
    for (const m of migrations) for (const q of m.queries) await db.prepare(q).run();
  });
}

/** A fixture SubjectId: 43 base64url characters starting with `tag`. */
export function subjectId(tag: string): string {
  return `Fixture${tag}`.padEnd(43, "_").slice(0, 43);
}

/** A fixture address under `example.test`. */
export function email(local: string): string {
  return `${local}@example.test`;
}

/** A fixture token hash: 64 lower-case hex characters from `n`. */
export function tokenHash(n: number): string {
  return n.toString(16).padStart(64, "0");
}

export const CLIENT: { readonly id: string; readonly name: string } = Object.freeze({ id: "client-fixture-1", name: "Fixture Client" });
export const OTHER_CLIENT: { readonly id: string; readonly name: string } = Object.freeze({ id: "client-fixture-2", name: "Other Fixture Client" });
export const SCOPES = "public";

/** D1's clock, read the way the triggers read it. */
export async function d1Now(): Promise<number> {
  const r = await db.prepare("SELECT unixepoch() AS now").first<{ now: number }>();
  if (r === null) throw new Error("no clock");
  return r.now;
}

/** Every row of `table`, raw. */
export async function rows(table: "subjects" | "last_used" | "audit_log" | "sign_in_links" | "sign_in_link_requests" | "grants_link_requests" | "grants_sessions" | "pending_owner_grants" | "owner_totp_state" | "owner_code_failures" | "owner_alerts" | "owner_backup_sets" | "owner_backup_codes" | "retired_refresh_tokens" | "lockdown_events" | "pending_owner_grant_marks" | "owner_totp_enrolments" | "sign_in_volume_alert" | "owner_sessions" | "owner_confirmations" | "owner_held_requests" | "owner_notices" | "owner_notice_mail"): Promise<Record<string, unknown>[]> {
  const sql = {
    subjects: "SELECT * FROM subjects",
    last_used: "SELECT * FROM last_used",
    audit_log: "SELECT * FROM audit_log",
    sign_in_links: "SELECT * FROM sign_in_links",
    sign_in_link_requests: "SELECT * FROM sign_in_link_requests",
    grants_link_requests: "SELECT * FROM grants_link_requests",
    grants_sessions: "SELECT * FROM grants_sessions",
    pending_owner_grants: "SELECT * FROM pending_owner_grants",
    owner_totp_state: "SELECT * FROM owner_totp_state",
    owner_code_failures: "SELECT * FROM owner_code_failures",
    owner_alerts: "SELECT * FROM owner_alerts ORDER BY window_start",
    owner_backup_sets: "SELECT * FROM owner_backup_sets ORDER BY created_at, set_id",
    owner_backup_codes: "SELECT * FROM owner_backup_codes ORDER BY code_hash",
    retired_refresh_tokens: "SELECT * FROM retired_refresh_tokens ORDER BY token_hash",
    lockdown_events: "SELECT * FROM lockdown_events ORDER BY id",
    pending_owner_grant_marks: "SELECT * FROM pending_owner_grant_marks ORDER BY cookie_hash",
    owner_totp_enrolments: "SELECT * FROM owner_totp_enrolments ORDER BY created_at, rowid",
    sign_in_volume_alert: "SELECT * FROM sign_in_volume_alert",
    owner_confirmations: "SELECT * FROM owner_confirmations ORDER BY opened_at, reference_hash",
    owner_held_requests: "SELECT * FROM owner_held_requests ORDER BY created_at, request_id",
    owner_notices: "SELECT * FROM owner_notices ORDER BY id",
    owner_notice_mail: "SELECT * FROM owner_notice_mail",
    owner_sessions: "SELECT * FROM owner_sessions ORDER BY created_at, session_hash",
  }[table];
  return (await db.prepare(sql).all()).results;
}

/** Runs `f` and answers the error it threw (fails the test if none). */
export async function refusal(f: () => Promise<unknown>): Promise<Error> {
  try {
    await f();
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected storage to refuse");
}
