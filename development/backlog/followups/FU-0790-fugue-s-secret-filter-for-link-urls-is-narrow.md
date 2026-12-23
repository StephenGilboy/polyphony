---
id: FU-790
picked_up_by: "Its own fix PR"
status: "done (fix PR: link URLs refuse random-looking tokens and credential-named parameters)"
---

Dec 19 security review: Fugue's check for secrets in link URLs knows only a few named key shapes, so other providers' keys in a link query would publish. The Owner chose broad checks everywhere (Dec 19); confirm that covers link URLs, then widen the check (a generic high-entropy token rule, with tests).

The fix reads "everywhere" as covering link URLs. A link is refused for a random-looking token or a credential-named parameter's value after the host. Done when merged.
