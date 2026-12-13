---
id: FU-442
picked_up_by: "FER-0004"
status: "closed: FER-0004 (PR #85): lifetimes through `tokenExchangeCallback`, `refreshTokenIdleTTL` unset, the record kept six hours past the Grant (`RECORD_GRACE_SECONDS`, pinned), the library's behaviour pinned at 1.4.2 (`test/node/library.test.ts`, `test/oauth/library.test.ts`); npm's advisory endpoint lists none for 1.4.2, GitHub's advisory API wasn't reachable from the build session"
---

FER-0001 (D-240): FER-0004 passes Counterpoint's `grantLifetime` and `accessTokenLifetime` through the Workers OAuth Provider's `tokenExchangeCallback`, never sets `refreshTokenIdleTTL`, and tests that the library agrees with Counterpoint (1.4.1 cuts a refreshed Access token to the Grant's remaining life and refuses a refresh with under 60 s left; at the code exchange D-240's bound covers it). Before pinning 1.4.1, read the 1.4.1/0.10.6 release notes (published the same day) and GitHub's advisories (npm's listed none on 2026-12-09).
