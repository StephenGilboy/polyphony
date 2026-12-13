---
id: FU-680
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

OPS-0003 (B19): the first production apply (run 49054720131, Dec 13) went through, but the production job ended red: `reachability.production-routes` threw "the request failed (no answer)" because the production host has no DNS record yet and no Worker is deployed there. A host that doesn't answer at all is exactly right for a staging-only or held Worker, and a failure for a deployed one. Count no answer as not answering for the first and as a named failure for the second; a refusal by `http.mjs`'s own rules still throws.
