---
id: FU-367
picked_up_by: "FER-0001"
status: "closed by FER-0001, except: the `secrets.json` row moves to FU-440 (Fermata is held from deploys), and the Owner's email change to FU-443"
---

INFRA-0006 (D-206, D-207): Fermata's side of the Subject pepper. Add `importSubjectPepper` (Web Crypto, non-extractable HMAC key, from the 43-character base64url secret, refusing any other spelling) and `deriveSubjectId` (HMAC over Counterpoint's `normaliseEmail`, then `subjectIdFromDigest`) to `@polyphony/counterpoint` or Fermata's shell, and run `crates/subject-id/vectors/subject-id.json` against them in workerd; add Fermata's row `{ "name": "SUBJECT_PEPPER", "kind": "subject-pepper" }` to `development/scripts/deploy/secrets.json`; keep FU-323's startup check (the Owner email derives the configured Owner SubjectId). Also decide how the Owner's email can change after the bootstrap: the bootstrap can't (it never holds an existing pepper), and the Owner's Private data is keyed by the old SubjectId.
