// Fermata's answer over the FERMATA binding (CAD-0003 PR 2, D-291). Pure.
// Nothing Fermata sends is trusted until it has this shape: a Subject id
// (43 base64url, canonical by Counterpoint's own SubjectId rule), a Grant id (the OAuth library's alphabet, bounded), a
// non-empty Scope string and an integer expiry. Anything else, a refusal
// included, is not a call context.
import { parseOwnerSubject } from "@polyphony/counterpoint";

export type FermataAnswer =
  | { readonly kind: "granted"; readonly subjectId: string; readonly grantId: string; readonly scopes: string; readonly expiresAt: number }
  | { readonly kind: "refused" }
  | { readonly kind: "locked" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ill-shaped" };

const SUBJECT_ID = /^[A-Za-z0-9_-]{43}$/;
const GRANT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SCOPES = /^[\x21-\x7e]+( [\x21-\x7e]+)*$/;
const MAX_SCOPES_CHARS = 1024;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads exactly Fermata's Lockdown answer, `{ ok: false, locked: true }` (FER-0009, D-360). */
const isLocked = (v: Record<string, unknown>): boolean => Object.keys(v).length === 2 && v.locked === true;

/** Reads exactly Fermata's answer for a token it couldn't check, `{ ok: false, unavailable: true }` (FU-880). */
const isUnavailable = (v: Record<string, unknown>): boolean => Object.keys(v).length === 2 && v.unavailable === true;

/** Reads the binding's answer: Fermata's `{ ok: false }` is a refusal, its Lockdown answer is locked, a token it couldn't check is unavailable; a granted answer must hold together; anything else is ill-shaped. */
export function readAnswer(v: unknown): FermataAnswer {
  if (!isObject(v)) return { kind: "ill-shaped" };
  if (v.ok === false) {
    if (Object.keys(v).length === 1) return { kind: "refused" };
    if (isUnavailable(v)) return { kind: "unavailable" };
    return isLocked(v) ? { kind: "locked" } : { kind: "ill-shaped" };
  }
  // A granted answer that also says locked or unavailable contradicts itself (FER-0009, FU-880).
  if (v.ok !== true || Object.hasOwn(v, "locked") || Object.hasOwn(v, "unavailable")) return { kind: "ill-shaped" };
  const { subjectId, grantId, scopes, expiresAt } = v;
  // Counterpoint's SubjectId parse (it reads any SubjectId, not only the Owner's): a non-canonical last character is ill-shaped, not a held-Scope refusal.
  if (typeof subjectId !== "string" || !SUBJECT_ID.test(subjectId) || !parseOwnerSubject(subjectId).ok) return { kind: "ill-shaped" };
  if (typeof grantId !== "string" || !GRANT_ID.test(grantId)) return { kind: "ill-shaped" };
  if (typeof scopes !== "string" || scopes.length > MAX_SCOPES_CHARS || !SCOPES.test(scopes)) return { kind: "ill-shaped" };
  if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) return { kind: "ill-shaped" };
  return Object.freeze({ kind: "granted" as const, subjectId, grantId, scopes, expiresAt });
}
