// The Owner code check (FER-0007, D-34), reusable by the hold's release,
// the Owner's all-Grants view (D-326) and, later, backup codes (FER-0008).
// The caller runs its own checks first (same origin, its cookie, expiry),
// so a request that fails them spends none of the Owner's hourly budget.
// Then: reserve the attempt under the limit (one statement), compare the
// code only if Counterpoint lets it be evaluated, and let Counterpoint
// decide. A release is not final until the caller commits it
// (commitOwnerCode), in one batch with whatever it releases. Every other
// evaluated code stays counted and writes owner_totp_failed. The code and
// the secret are never logged, stored or answered.
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { MAX_FAILED_CODES, decide, evaluate, stepsFor, wellFormed, windowStart } from "../../domain/owner_grant/code.ts";
import { type D1Database, appendAudit, reserveOwnerAttempt } from "../storage/index.ts";
import { matchStep } from "./totp.ts";

export type OwnerCodeOutcome =
  | { readonly kind: "Release"; readonly step: number; readonly attemptId: string }
  | { readonly kind: "Refuse" }
  | { readonly kind: "Deny" }
  | { readonly kind: "Locked" }
  | { readonly kind: "failed" };

export interface OwnerCodeRequest {
  readonly key: CryptoKey;
  /** The configured Owner's SubjectId. */
  readonly owner: string;
  readonly code: string;
  readonly now: number;
  /** 32 random lower-case hex characters, fresh for this attempt. */
  readonly attemptId: string;
}

const FAILED: OwnerCodeOutcome = Object.freeze({ kind: "failed" });

export async function checkOwnerCode(db: D1Database, r: OwnerCodeRequest): Promise<OwnerCodeOutcome> {
  const since = windowStart(r.now);
  const steps = stepsFor(r.now);
  if (since === null || steps === null) return FAILED;
  const reserved = await reserveOwnerAttempt(db, { owner: r.owner, attemptId: r.attemptId, now: r.now, since, max: MAX_FAILED_CODES });
  if (!reserved.ok) return FAILED;
  const facts = reserved.value;
  const matched = evaluate(facts) && wellFormed(r.code) ? await matchStep(r.key, r.code, steps) : undefined;
  const decision = decide(facts, matched);
  if (decision === null) return FAILED;
  if (decision.kind === "Release") return Object.freeze({ kind: "Release", step: decision.step, attemptId: r.attemptId });
  if (decision.kind === "Locked") return Object.freeze({ kind: "Locked" });
  const entry = makeAuditEntry({ event: "owner_totp_failed", subjectId: r.owner });
  if (!entry.ok || !(await appendAudit(db, entry.value)).ok) return FAILED;
  return Object.freeze({ kind: decision.kind });
}
