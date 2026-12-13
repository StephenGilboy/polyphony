---
group: "2026-12-08 The Subject pepper"
---

### D-207 One SubjectId derivation, pinned by test vectors; a native-only tool crate computes it for the bootstrap [PROPOSED 2026-12-08; written by INFRA-0006; refines D-11 with D-197; applies D-25; amends D-24, which names the Rust crates, by adding one of a new kind: `subject-id`, a native-only tool crate (never built for wasm32, never a dependency of a Worker or of a core crate) that holds no rules of its own and composes Counterpoint's]
- `SubjectId = subject_from_digest(HMAC-SHA256(key = pepper, message = UTF-8 bytes of normalise_email(address)))`, with the pepper exactly 32 bytes, stored as unpadded base64url and refused in any other spelling. Counterpoint owns normalisation and the SubjectId's encoding; the HMAC is the platform's.
- Three engines compute it, and each runs `crates/subject-id/vectors/subject-id.json`: the `subject-id` crate (Rust, native only, the bootstrap's), Fermata (Web Crypto with a non-extractable key, then Counterpoint's `subjectIdFromDigest`; FU-367), and the deploy's check (`node:crypto` over the stored normalised address, which it refuses unless already normalised; never a second normaliser).
- Changing any part changes every SubjectId: it is a re-key, with a new vectors file.
*Why:* the Owner's SubjectId and every Visitor's must come out the same from the bootstrap and from Fermata, or the Owner is a stranger to their own site.
*Alternative:* the bootstrap derives through `@polyphony/counterpoint` (Counterpoint's `normaliseEmail` and `subjectIdFromDigest` around Web Crypto's HMAC, Fermata's own engine), leaving two engines and no new crate, at the cost of a WASM build and edge's install on Stephen's machine before every bootstrap run and the bootstrap loading the edge workspace. Rejected for that cost; the vectors still pin Fermata's engine to the crate's answers.
