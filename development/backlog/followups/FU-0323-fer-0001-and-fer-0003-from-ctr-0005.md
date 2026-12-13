---
id: FU-323
picked_up_by: "FER-0001, FER-0003"
status: "open: FER-0001's part done (derivation from the normalised address only through `deriveSubjectId`, which answers that form for storing and mailing; the startup Owner check; a malformed or `chat` Owner refuses to serve); FER-0003 mails and stores only `normalised`"
---

FER-0001 and FER-0003, from CTR-0005 (D-197): mail the Sign-in link to, store, and derive the Subject from `normaliseEmail`'s result only, never the address as typed; HMAC it in Web Crypto with the Subject pepper (D-142) non-extractable and pass the digest to `subjectIdFromDigest`; at startup check that the Owner's email derives the configured Owner SubjectId; a malformed Owner value refuses to start (never "no Owner").
