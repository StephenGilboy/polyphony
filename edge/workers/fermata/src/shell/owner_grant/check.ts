// The Owner code check (FER-0007, D-34), reusable by the hold's release
// and the Owner's all-Grants view (D-326). An Owner code is a TOTP code or
// a backup code (FER-0008, D-36): both share the reservation, the lockout
// and the commit, so every caller takes either.
// The caller runs its own checks first (same origin, its cookie, expiry),
// so a request that fails them spends none of the Owner's hourly budget.
// Then: reserve the attempt under the limit (one statement), compare the
// code only if Counterpoint lets it be evaluated, and let Counterpoint
// decide. A release is not final until the caller commits it
// (commitOwnerCode), in one batch with whatever it releases. Every other
// evaluated code stays counted and writes owner_totp_failed. Every caller
// names its use: one that would make an Owner proof (Counterpoint's list,
// D-441) never answers Release but Held, which only a Held owner request may
// spend. The code and
// the secret are never logged, stored or answered.
import { type OwnerCodeUse, type OwnerProof, needsInbox } from "@polyphony/counterpoint";
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { MAX_FAILED_CODES, codeKind, decide, decideBackup, evaluate, stepsFor, wellFormed, windowStart } from "../../domain/owner_grant/code.ts";
import { type D1Database, type Guess, type Spend, appendAudit, findBackupCode, reserveOwnerGuess } from "../storage/index.ts";
import { backupCodeHash } from "./backup.ts";
import { matchStep } from "./totp.ts";

/** What the check answers. A Release names what the caller's commit uses up; spentReuse marks a backup code entered again after it was spent (PR 3 alerts on it). */
export type OwnerCodeOutcome =
  | { readonly kind: "Release"; readonly spend: Spend; readonly guessId: string }
  /** The code is right, and what it was used for also takes a code from the Owner's inbox: only holdRequest's batch may spend it (FER-0019, D-441). */
  | { readonly kind: "Held"; readonly proof: OwnerProof; readonly spend: Spend; readonly guessId: string }
  | { readonly kind: "Refuse"; readonly spentReuse: boolean }
  | { readonly kind: "Deny"; readonly spentReuse: boolean }
  | { readonly kind: "Locked" }
  | { readonly kind: "failed" };

export interface OwnerCodeRequest {
  /** What the code would do. */
  readonly use: OwnerCodeUse;
  /** The TOTP secret's key. */
  readonly key: CryptoKey;
  /** OWNER_BACKUP_PEPPER's key; null finds no backup code. */
  readonly backupKey: CryptoKey | null;
  /** The configured Owner's SubjectId. */
  readonly owner: string;
  readonly code: string;
  readonly now: number;
  /** 32 random lower-case hex characters, fresh for this attempt. */
  readonly guessId: string;
}

const FAILED: OwnerCodeOutcome = Object.freeze({ kind: "failed" });

export async function checkOwnerCode(db: D1Database, r: OwnerCodeRequest): Promise<OwnerCodeOutcome> {
  const inbox = needsInbox(r.use);
  if (!inbox.ok) return FAILED;
  const since = windowStart(r.now);
  const steps = stepsFor(r.now);
  if (since === null || steps === null) return FAILED;
  const reserved = await reserveOwnerGuess(db, { owner: r.owner, guessId: r.guessId, now: r.now, since, max: MAX_FAILED_CODES });
  if (!reserved.ok) return FAILED;
  const facts = reserved.value;
  const kind = codeKind(r.code);
  const outcome = kind.kind === "Backup" ? await backup(db, r, facts, kind.code) : await totp(r, facts, steps);
  if (outcome.kind === "Release" && inbox.value !== null) return Object.freeze({ kind: "Held", proof: inbox.value, spend: outcome.spend, guessId: outcome.guessId });
  if (outcome.kind !== "Refuse" && outcome.kind !== "Deny") return outcome;
  const entry = makeAuditEntry({ event: "owner_totp_failed", subjectId: r.owner });
  if (!entry.ok || !(await appendAudit(db, entry.value)).ok) return FAILED;
  return outcome;
}

async function totp(r: OwnerCodeRequest, facts: Guess, steps: readonly number[]): Promise<OwnerCodeOutcome> {
  const matched = evaluate(facts) && wellFormed(r.code) ? await matchStep(r.key, r.code, steps) : undefined;
  const decision = decide(facts, matched);
  if (decision === null) return FAILED;
  if (decision.kind === "Release") return Object.freeze({ kind: "Release", spend: Object.freeze({ step: decision.step }), guessId: r.guessId });
  if (decision.kind === "Locked") return Object.freeze({ kind: "Locked" });
  return Object.freeze({ kind: decision.kind, spentReuse: false });
}

/** A backup code: looked up by its keyed hash in the Owner's live set only when the guess may be evaluated; no pepper finds nothing. */
async function backup(db: D1Database, r: OwnerCodeRequest, facts: Guess, normalised: string): Promise<OwnerCodeOutcome> {
  let found: "Unspent" | "Spent" | "Unknown" = "Unknown";
  let hash: string | null = null;
  if (evaluate(facts) && r.backupKey !== null) {
    hash = await backupCodeHash(r.backupKey, normalised);
    const read = await findBackupCode(db, r.owner, hash);
    if (!read.ok) return FAILED;
    found = read.value;
  }
  const decision = decideBackup(facts, found);
  if (decision === null) return FAILED;
  if (decision.kind === "Release") return hash === null ? FAILED : Object.freeze({ kind: "Release", spend: Object.freeze({ backup: hash, now: r.now }), guessId: r.guessId });
  if (decision.kind === "Locked") return Object.freeze({ kind: "Locked" });
  return Object.freeze({ kind: decision.kind, spentReuse: decision.spent_reuse });
}
