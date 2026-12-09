// INFRA-0006 (D-206, D-207): the deploy's Owner check. The pinned vectors in
// crates/subject-id give the same SubjectIds here (node:crypto) as in the
// Rust derivation; every pepper and address is synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isNormalisedForm, ownerSubjectProblem, parsePepper, subjectIdOf } from "../../../deploy/lib/subject.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const V = JSON.parse(readFileSync(join(ROOT, "crates/subject-id/vectors/subject-id.json"), "utf8"));
const NAMES = /POLYPHONY_SUBJECT_PEPPER|POLYPHONY_OWNER_EMAIL|POLYPHONY_OWNER_SUBJECT_ID/;

test("given each accepted vector's pepper, normalised email and SubjectId, the deploy's check agrees with the Rust derivation", () => {
  assert.ok(V.accepted.some((a) => a.email === a.normalised), "a vector whose input is already normalised");
  for (const a of V.accepted) {
    assert.equal(subjectIdOf(parsePepper(a.pepper), a.normalised), a.subject_id, a.name);
    assert.equal(ownerSubjectProblem({ pepper: a.pepper, email: a.normalised, subjectId: a.subject_id }), null, a.name);
  }
});

test("security: given each refused vector's pepper, the check refuses it, naming the variable and not repairing it", () => {
  for (const r of V.refused.filter((x) => x.refusal.startsWith("pepper:"))) {
    assert.equal(parsePepper(r.pepper), null, r.name);
    const p = ownerSubjectProblem({ pepper: r.pepper, email: V.accepted[0].normalised, subjectId: V.accepted[0].subject_id });
    assert.match(p, /POLYPHONY_SUBJECT_PEPPER is not 32 bytes/, r.name);
    if (r.pepper) assert.ok(!p.includes(r.pepper), r.name);
  }
});

// The refused vectors' non-ASCII addresses, as given and lower-cased while
// still non-ASCII (ó, the Cyrillic о are already lower-case, so only the
// ASCII rule refuses them); the Kelvin sign U+212A lower-cases to ASCII "k",
// so it is checked as given.
const NON_ASCII = [...new Set(V.refused.filter((r) => r.refusal === "invalid email: non-ASCII character").flatMap((r) => [r.email, r.email.toLowerCase()]))].filter((e) => /[^\x00-\x7f]/.test(e));

test("given the refused vectors, their non-ASCII addresses include lower-case ones and the real Kelvin sign", () => {
  assert.ok(NON_ASCII.includes("\u00F3wner@example.test"), "ó, lower-case");
  assert.ok(NON_ASCII.includes("\u043Ewner@example.test"), "the Cyrillic look-alike, lower-case");
  assert.ok(NON_ASCII.includes("\u212Aelvin@example.test"), "the Kelvin sign U+212A, not ASCII K");
});

test("security: given an Owner email that isn't in its normalised form (spaces, capitals, a tab, non-ASCII), the check refuses rather than normalising it", () => {
  const a = V.accepted[0];
  for (const email of [` ${a.normalised}`, `${a.normalised}\n`, a.normalised.toUpperCase(), "Owner@example.test", "\u212Aelvin@example.test", "owner@b@example.test", "", ...NON_ASCII]) {
    assert.equal(isNormalisedForm(email), false, JSON.stringify(email));
    const p = ownerSubjectProblem({ pepper: a.pepper, email, subjectId: a.subject_id });
    assert.match(p, /POLYPHONY_OWNER_EMAIL is not in its normalised form/, JSON.stringify(email));
    if (email.trim()) assert.ok(!p.includes(email.trim()), "the refusal quotes the address");
  }
  for (const v of V.accepted.filter((x) => x.email !== x.normalised)) {
    assert.ok(ownerSubjectProblem({ pepper: v.pepper, email: v.email, subjectId: v.subject_id }), `${v.name}: the typed form is refused`);
  }
});

test("security: given a replaced pepper, an edited SubjectId or a changed email, the check refuses, naming the three variables and no value", () => {
  const a = V.accepted[0];
  const other = randomBytes(32).toString("base64url");
  const cases = [
    { pepper: other, email: a.normalised, subjectId: a.subject_id },
    { pepper: a.pepper, email: a.normalised, subjectId: V.accepted[4].subject_id },
    { pepper: a.pepper, email: "someone@example.test", subjectId: a.subject_id },
  ];
  for (const c of cases) {
    const p = ownerSubjectProblem(c);
    assert.match(p, /POLYPHONY_SUBJECT_PEPPER, POLYPHONY_OWNER_EMAIL and POLYPHONY_OWNER_SUBJECT_ID don't agree/);
    for (const v of [c.pepper, c.email, c.subjectId]) assert.ok(!p.includes(v), "a refusal quotes a value");
  }
});

test("security: given a SubjectId that isn't 43 base64url characters, or a missing value, the check refuses naming the variable", () => {
  const a = V.accepted[0];
  assert.match(ownerSubjectProblem({ pepper: a.pepper, email: a.normalised, subjectId: "fixture-subject" }), /POLYPHONY_OWNER_SUBJECT_ID is not a SubjectId/);
  assert.match(ownerSubjectProblem({ pepper: a.pepper, email: a.normalised, subjectId: `${a.subject_id}=` }), /POLYPHONY_OWNER_SUBJECT_ID is not a SubjectId/);
  for (const k of ["pepper", "email", "subjectId"]) assert.match(ownerSubjectProblem({ pepper: a.pepper, email: a.normalised, subjectId: a.subject_id, [k]: undefined }), NAMES);
});

test("security: given staging's pepper and Owner SubjectId, production's pepper derives nothing there", () => {
  const email = "owner@example.test";
  const staging = randomBytes(32);
  const production = randomBytes(32);
  const stagingId = subjectIdOf(staging, email);
  assert.equal(ownerSubjectProblem({ pepper: staging.toString("base64url"), email, subjectId: stagingId }), null);
  assert.match(ownerSubjectProblem({ pepper: production.toString("base64url"), email, subjectId: stagingId }), /don't agree/);
});
