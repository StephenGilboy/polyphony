---
id: FU-134
picked_up_by: "OVT-0007, Fermata's sign-in story"
status: "done (FER-0003, CAD-0005 and OVT-0007: production's root calls `modules/turnstile` for Fermata and the chat, staging uses the test pair; `cloudflare_ruleset` is on the naming rule's list)"
---

Call `infra/modules/turnstile` with the Worker's component (`polyphony-<component>-<environment>`); add any new resource type (Rate Limiting, a Durable Object) to the naming rule's reviewed list in `development/scripts/infra/lib/static-checks.mjs`.
