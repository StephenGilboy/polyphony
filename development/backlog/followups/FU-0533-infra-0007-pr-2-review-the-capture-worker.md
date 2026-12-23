---
id: FU-533
picked_up_by: "INFRA-0007 PR 4's first staging run, or FER-0003"
status: "done (the nightly's `fermata.sign-in-replay` reads a real Sign-in email from the capture store, so the Worker accepts Cloudflare's header; last seen 2026-12-23)"
---

INFRA-0007 PR 2 review: the capture Worker's `Authentication-Results` reader fails closed on any format it doesn't know. At the first real Sign-in email to the capture address (after the infra PR and FER-0003), confirm the message is accepted rather than refused `not_authenticated`; if Cloudflare's field differs from the documented shape, adjust the parser and its table, never loosen it to accept unknown shapes.
