---
id: FU-496
picked_up_by: "FER-0003 PR 5 (moved from PR 4 at its round 1)"
status: "closed: FER-0003 PR 5 (`test/oauth/turnstile-host.test.ts`)"
---

FER-0003 PR 3 round 2 (non-blocking): the Turnstile hostname comes from the issuer's `hostname`, and swapping it back to `host` survives the suite, because the test issuer has no port and staging's test pair checks no hostname. Add a production-project test whose issuer has a port and assert the strict check's hostname.
