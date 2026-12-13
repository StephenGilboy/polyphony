---
id: FU-134
picked_up_by: "OVT-0007, Fermata's sign-in story"
status: "open: FER-0003 PR 3b added the Rate Limiting binding; PR 3c settled Fermata's staging (Cloudflare's test pair, no widget) and moved its production widget to FU-497"
---

Call `infra/modules/turnstile` with the Worker's component (`polyphony-<component>-<environment>`); add any new resource type (Rate Limiting, a Durable Object) to the naming rule's reviewed list in `development/scripts/infra/lib/static-checks.mjs`.
