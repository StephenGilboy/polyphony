---
id: FU-023
picked_up_by: "FER-0004 / CTR-0002"
status: "closed: CTR-0002 (PR #19) checked `@cloudflare/workers-oauth-provider` 1.4.0: grant ids are 16 characters of `A-Za-z0-9-_`, so they fit"
---

Confirm the OAuth library's grant ids fit `GrantId` (`[A-Za-z0-9_-]{1,64}`).
