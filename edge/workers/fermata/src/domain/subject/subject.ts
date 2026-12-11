// A Subject as Fermata stores it (FER-0002): the SubjectId beside the
// normalised email it was derived from (D-11). Pure and shape-only: the
// normalising and the derivation are Counterpoint's (FER-0001's
// subjectFor); this only refuses values the store could never hold,
// naming the field and never echoing the value.

/** A recorded Subject: frozen. */
export type Subject = { readonly subjectId: string; readonly email: string };

export type SubjectRefusal = { readonly code: "invalid_field"; readonly field: "subject_id" | "email" };

export type SubjectMade = { readonly ok: true; readonly value: Subject } | { readonly ok: false; readonly error: SubjectRefusal };

/** The longest normalised address (D-197). */
export const MAX_EMAIL_CHARS = 254;

const SUBJECT_ID = /^[A-Za-z0-9_-]{43}$/;

/** Whether `s` has a SubjectId's shape: 43 characters of unpadded base64url (D-207). */
export function isSubjectId(s: string): boolean {
  return SUBJECT_ID.test(s);
}

function refuse(field: SubjectRefusal["field"]): SubjectMade {
  return Object.freeze({ ok: false as const, error: Object.freeze({ code: "invalid_field" as const, field }) });
}

/** A Subject from the normalised address and the SubjectId it derived to. */
export function makeSubject(normalised: string, subjectId: string): SubjectMade {
  if (!isSubjectId(subjectId)) return refuse("subject_id");
  if (normalised.length === 0 || normalised.length > MAX_EMAIL_CHARS) return refuse("email");
  return Object.freeze({ ok: true as const, value: Object.freeze({ subjectId, email: normalised }) });
}
