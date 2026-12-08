// The deploy's Owner check (INFRA-0006; D-11, D-197, D-206, D-207): the
// staging and production deploys refuse unless the environment's Subject
// pepper, its stored Owner email and POLYPHONY_OWNER_SUBJECT_ID agree. Pure.
//
// The email must already be in its normalised form (the bootstrap stores it
// so): it is refused otherwise, never normalised here, so there is no second
// normaliser. The pepper is refused unless it is exactly 32 bytes in its one
// spelling (unpadded base64url), never trimmed or padded. The derivation is
// the one in crates/subject-id (its vectors pin both). Refusals name the
// variables, never their values.
import { createHmac, timingSafeEqual } from "node:crypto";

export const PEPPER = "POLYPHONY_SUBJECT_PEPPER";
export const EMAIL = "POLYPHONY_OWNER_EMAIL";
export const SUBJECT = "POLYPHONY_OWNER_SUBJECT_ID";
const B64URL_43 = /^[A-Za-z0-9_-]{43}$/;

/** The pepper's 32 bytes, or null unless `text` is their one spelling. */
export function parsePepper(text) {
  if (typeof text !== "string" || !B64URL_43.test(text)) return null;
  const bytes = Buffer.from(text, "base64url");
  // Node's decoder ignores non-zero trailing bits; the round trip refuses them.
  if (bytes.length !== 32 || bytes.toString("base64url") !== text) return null;
  return bytes;
}

/** True when `email` is already in D-197's normalised form's shape: printable ASCII, no space, no capital. */
export function isNormalisedForm(email) {
  return typeof email === "string" && /^[\x21-\x7e]+$/.test(email) && email === email.toLowerCase() && email.split("@").length === 2;
}

/** The SubjectId of an already-normalised address under the pepper's bytes. */
export function subjectIdOf(pepperBytes, normalisedEmail) {
  return createHmac("sha256", pepperBytes).update(Buffer.from(normalisedEmail, "utf8")).digest("base64url");
}

/** null when the three agree, else a refusal naming the variables only. */
export function ownerSubjectProblem({ pepper, email, subjectId }) {
  const key = parsePepper(pepper);
  if (!key) return `${PEPPER} is not 32 bytes of unpadded base64url (it is never trimmed or padded); re-run the bootstrap or see the deploy runbook`;
  if (!isNormalisedForm(email)) return `${EMAIL} is not in its normalised form (D-197: trimmed, ASCII, lower-case); the bootstrap stores it so; re-run it or see the deploy runbook`;
  if (typeof subjectId !== "string" || !B64URL_43.test(subjectId)) return `${SUBJECT} is not a SubjectId (43 base64url characters); the bootstrap sets it; see the deploy runbook`;
  const want = Buffer.from(subjectIdOf(key, email), "utf8");
  const got = Buffer.from(subjectId, "utf8");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return `${PEPPER}, ${EMAIL} and ${SUBJECT} don't agree; re-run the bootstrap or see the deploy runbook`;
  return null;
}
