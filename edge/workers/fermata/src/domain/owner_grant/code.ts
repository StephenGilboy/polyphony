// The Owner code rules as Fermata asks them (FER-0007, D-34, D-30): every
// decision is Counterpoint's. A Counterpoint refusal (a time out of range)
// is reported as such, never turned into a release.
import {
  type BackupDecision,
  type BackupFound,
  type CodeDecision,
  MAX_FAILED_CODES,
  type OwnerCodeKind,
  acceptBackup,
  acceptCode,
  alertWindowSince,
  attemptAllowed,
  candidateSteps,
  codeWellFormed,
  failureWindowStart,
  isOwner,
  ownerCodeKind,
  ownerTotpSource,
  pendingExpired,
} from "@polyphony/counterpoint";

export { MAX_FAILED_CODES };
export type { BackupDecision, BackupFound, CodeDecision, OwnerCodeKind };

/** What the shell knows about one attempt, before and after the compare. */
export interface GuessFacts {
  readonly reserved: boolean;
  readonly count: number;
  readonly lastUsed: number | undefined;
}

/** The time after which failed codes still count, or null. */
export function windowStart(now: number): number | null {
  const r = failureWindowStart(now);
  return r.ok ? r.value : null;
}

/** The steps to compare the code against, or null when Counterpoint refuses `now`. */
export function stepsFor(now: number): readonly number[] | null {
  const r = candidateSteps(now);
  return r.ok ? r.value : null;
}

/**
 * Whether a confirm must wait for the authenticator's next code (FER-0012):
 * a step moves forward only, so while the current step is at or before the
 * Owner's last used one, no code the app shows now can pass. `lastUsed`
 * null is no step used yet. Null when Counterpoint refuses `now`. Asked
 * before any guess is reserved, so waiting counts nothing.
 */
export function mustWaitForNextStep(lastUsed: number | null, now: number): boolean | null {
  const r = candidateSteps(now);
  if (!r.ok) return null;
  const [, current] = r.value; // Counterpoint's tuple is (before, current, after).
  return lastUsed !== null && current <= lastUsed;
}

/** Whether the code is exactly six ASCII digits; anything Counterpoint can't read is not. */
export function wellFormed(code: unknown): boolean {
  if (typeof code !== "string") return false;
  const r = codeWellFormed(code);
  return r.ok && r.value;
}

/** Whether to compare at all: only for a reserved attempt that Counterpoint lets evaluate. */
export function evaluate(facts: GuessFacts): boolean {
  if (!facts.reserved) return false;
  const r = attemptAllowed(facts.count - 1);
  return r.ok && r.value === "Evaluate";
}

/**
 * What the code does, given the step the compare matched (if any). An
 * attempt that wasn't reserved never matched anything: the Owner is
 * locked out, or another request filled the hour first.
 */
export function decide(facts: GuessFacts, matched: number | undefined): CodeDecision | null {
  const failedBefore = facts.reserved ? facts.count - 1 : Math.max(facts.count, MAX_FAILED_CODES);
  const r = acceptCode(facts.reserved ? matched : undefined, facts.lastUsed, failedBefore);
  return r.ok ? r.value : null;
}

/** What kind of Owner code was typed (FER-0008): a TOTP code, a backup code in its normal form, or neither. A Counterpoint refusal is Malformed. */
export function codeKind(typed: string): OwnerCodeKind {
  const r = ownerCodeKind(typed);
  return r.ok ? r.value : { kind: "Malformed" };
}

/**
 * What a backup code does, given what the live set holds for it (D-36).
 * Like decide: a guess that wasn't reserved is never looked up, so it is
 * Unknown with the limit reached, which Counterpoint answers Locked.
 */
export function decideBackup(facts: GuessFacts, found: BackupFound): BackupDecision | null {
  const failedBefore = facts.reserved ? facts.count - 1 : Math.max(facts.count, MAX_FAILED_CODES);
  const r = acceptBackup(facts.reserved ? found : "Unknown", failedBefore);
  return r.ok ? r.value : null;
}

/** Which secret checks Owner codes (FER-0012, D-374): Counterpoint's answer, or null when it refuses an input. */
export function totpSource(deployFingerprint: string | undefined, liveReplaces: string | undefined): "Deploy" | "Stored" | "Absent" | null {
  const r = ownerTotpSource(deployFingerprint, liveReplaces);
  return r.ok ? r.value : null;
}

/** Whether a Pending owner grant made at createdAt has run out by now; null when Counterpoint refuses a time. */
export function pendingTimedOut(createdAt: number, now: number): boolean | null {
  const r = pendingExpired(createdAt, now);
  return r.ok ? r.value : null;
}

/** The time after which an Owner alert window is still open at now (D-331), or null. */
export function alertWindowStart(now: number): number | null {
  const r = alertWindowSince(now);
  return r.ok ? r.value : null;
}

/**
 * The Owner's link cap for a Sign-in link request (D-331, FER-0007 PR 4c):
 * for the Owner's Subject, a link's lifetime, within which the same browser
 * gets no second link; none for a Visitor. Counterpoint decides who the
 * Owner is; a refusal there applies the cap, so it fails toward fewer links.
 */
export function ownerLinkCap(subjectId: string, ownerSubjectId: string, linkLifetime: number): { readonly linkLifetime: number } | undefined {
  const owner = isOwner(subjectId, ownerSubjectId);
  return owner.ok && !owner.value ? undefined : { linkLifetime };
}

/**
 * Whether a Grants session's Subject is the Owner (FER-0005 PR 4a, D-326):
 * Counterpoint decides; a refusal there answers false, so the page shows
 * only the session Subject's own Grants and offers no Owner step.
 */
export function grantsSessionIsOwner(subjectId: string, ownerSubjectId: string): boolean {
  const owner = isOwner(subjectId, ownerSubjectId);
  return owner.ok && owner.value;
}
