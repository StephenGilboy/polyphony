// The scheduled retention run (FER-0010, D-39, D-364): part of the hourly
// cron. Each record kind is its own step, so one failing step is logged
// and the others still run. Counterpoint works out every cutoff and judges
// every Subject; this reads rows, asks, and deletes by key, a batch at a
// time. It writes no Audit entry and logs counts per kind, never an email
// or a SubjectId.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { type RetentionRecord, lapsedGrantCutoff, retentionCutoff, subjectCandidateCutoff, subjectForgettable, subjectLiveGrantCutoff } from "@polyphony/counterpoint";
import type { Fermata } from "../startup.ts";
import {
  type D1Database,
  type Stored,
  deleteDueAuditEntries,
  deleteDueGrantsSessions,
  deleteDueOwnerConfirmations,
  deleteDueOwnerHeldRequests,
  deleteDueOwnerSessions,
  deleteDuePendingOwnerGrants,
  deleteDueRetiredRefreshTokens,
  deleteDueSignInLinks,
  deleteDueSubject,
  type SubjectCandidate,
  subjectCandidates,
  subjectGrantTimes,
} from "../storage/index.ts";

/** The most rows of one kind deleted in one statement. */
export const RETENTION_BATCH = 500;
/** The most Audit batches one run deletes; a larger backlog drains over later runs. */
export const AUDIT_BATCHES_MAX = 10;
/** The most Subjects one page of candidates holds. */
export const SUBJECT_BATCH = 50;
/** The most candidate pages one run judges: Subjects it keeps are paged past, never judged again and again at the front. */
export const SUBJECT_PAGES_MAX = 10;

/** The run's step names, as logged. */
export type RetentionStep = "sign_in_link" | "grants_session" | "owner_confirmation" | "owner_session" | "owner_held_request" | "pending_owner_grant" | "retired_refresh_token" | "audit_log" | "subject";

type Run = { readonly f: Pick<Fermata, "log" | "ownerSubjectId">; readonly db: D1Database; readonly api: Pick<OAuthHelpers, "listUserGrants">; readonly now: number };

class StepFailed extends Error {}

function cutoffOf(record: RetentionRecord, now: number): number {
  const c = retentionCutoff(record, now);
  if (!c.ok || c.value === null) throw new StepFailed();
  return c.value;
}

function counted(r: Stored<number>): number {
  if (!r.ok) throw new StepFailed();
  return r.value;
}

async function auditEntries(r: Run): Promise<number> {
  const cutoff = cutoffOf("audit_log", r.now);
  let total = 0;
  for (let i = 0; i < AUDIT_BATCHES_MAX; i++) {
    const n = counted(await deleteDueAuditEntries(r.db, cutoff, RETENTION_BATCH));
    total += n;
    if (n < RETENTION_BATCH) break;
  }
  return total;
}

async function retiredTokens(r: Run): Promise<number> {
  const lapsed = lapsedGrantCutoff("retired_refresh_token", r.now);
  if (!lapsed.ok || lapsed.value === null) throw new StepFailed();
  return counted(await deleteDueRetiredRefreshTokens(r.db, cutoffOf("retired_refresh_token", r.now), lapsed.value, RETENTION_BATCH));
}

/** Whether the OAuth library still lists a Grant for the Subject: then it stays, whatever the Audit log says. */
async function libraryHolds(r: Run, subjectId: string): Promise<boolean> {
  const listed = await r.api.listUserGrants(subjectId, { limit: 1 });
  return listed.items.length > 0;
}

/** Judges one candidate and deletes it if due: whether it went, was kept, or a read or delete failed. */
async function judgeSubject(r: Run, s: SubjectCandidate, candidateCutoff: number): Promise<"gone" | "kept" | "failed"> {
  try {
    const grants = await subjectGrantTimes(r.db, s.subjectId);
    if (!grants.ok) return "failed";
    if (grants.value === null) return "kept";
    const verdict = subjectForgettable(s.subjectId, r.f.ownerSubjectId, s.createdAt, grants.value, r.now);
    if (!verdict.ok) return "failed";
    if (verdict.value !== "Forget" || (await libraryHolds(r, s.subjectId))) return "kept";
    const deleted = await deleteDueSubject(r.db, s.subjectId, candidateCutoff);
    if (!deleted.ok) return "failed";
    return deleted.value ? "gone" : "kept";
  } catch {
    return "failed";
  }
}

async function subjects(r: Run): Promise<number> {
  const candidate = subjectCandidateCutoff(r.now);
  const live = subjectLiveGrantCutoff(r.now);
  if (!candidate.ok || !live.ok) throw new StepFailed();
  let gone = 0;
  let failed = false;
  let after: SubjectCandidate | null = null;
  for (let page = 0; page < SUBJECT_PAGES_MAX; page++) {
    const found = await subjectCandidates(r.db, { candidateCutoff: candidate.value, liveGrantCutoff: live.value, owner: r.f.ownerSubjectId, after, limit: SUBJECT_BATCH });
    if (!found.ok) throw new StepFailed();
    for (const s of found.value) {
      const judged = await judgeSubject(r, s, candidate.value);
      if (judged === "failed") failed = true;
      if (judged === "gone") gone += 1;
    }
    after = found.value.at(-1) ?? null;
    if (found.value.length < SUBJECT_BATCH) break;
  }
  if (failed) throw new StepFailed();
  return gone;
}

const STEPS: readonly (readonly [RetentionStep, (r: Run) => Promise<number>])[] = [
  ["sign_in_link", async (r) => counted(await deleteDueSignInLinks(r.db, cutoffOf("sign_in_link", r.now), RETENTION_BATCH))],
  ["grants_session", async (r) => counted(await deleteDueGrantsSessions(r.db, cutoffOf("grants_session", r.now), RETENTION_BATCH))],
  // Before the sessions, whose rows would take theirs along uncounted.
  ["owner_confirmation", async (r) => counted(await deleteDueOwnerConfirmations(r.db, cutoffOf("owner_confirmation", r.now), RETENTION_BATCH))],
  ["owner_session", async (r) => counted(await deleteDueOwnerSessions(r.db, cutoffOf("owner_session", r.now), RETENTION_BATCH))],
  ["owner_held_request", async (r) => counted(await deleteDueOwnerHeldRequests(r.db, cutoffOf("owner_held_request", r.now), RETENTION_BATCH))],
  ["pending_owner_grant", async (r) => counted(await deleteDuePendingOwnerGrants(r.db, cutoffOf("pending_owner_grant", r.now), RETENTION_BATCH))],
  ["retired_refresh_token", retiredTokens],
  ["audit_log", auditEntries],
  ["subject", subjects],
];

/** One run at now (the Worker's Unix seconds): every step, each caught and logged on its own. */
export async function retentionRun(f: Pick<Fermata, "log" | "ownerSubjectId">, db: D1Database, api: Pick<OAuthHelpers, "listUserGrants">, now: number): Promise<void> {
  const r: Run = { f, db, api, now };
  for (const [step, run] of STEPS) {
    try {
      const count = await run(r);
      f.log.event("retention_ran", { reason: step, count });
    } catch {
      f.log.problem("retention_failed", { reason: step });
    }
  }
}
