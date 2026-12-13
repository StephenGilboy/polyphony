---
id: FU-553
picked_up_by: "FER-0004's file; the next Fermata story"
status: "open"
---

CAD-0003 plan review: pin in Fermata's `library.test.ts` that an authorize request without `resource` is bound to the sole configured resource in `@cloudflare/workers-oauth-provider`, so a library upgrade that changes it fails a test.
