---
id: FU-497
picked_up_by: "FU-476 (production's Fermata)"
status: "open"
---

FER-0003 PR 3c (D-267): production's Turnstile. Call `infra/modules/turnstile` from `infra/roots/production/fermata.tf` (component `fermata`, mode `managed`, domains the production host), give the module a sensitive `secret` output, and deliver its `sitekey` as Fermata's production `TURNSTILE_SITEKEY` (a placeholder the deploy fills from production's outputs) and its `secret` as the `TURNSTILE_SECRET` Worker secret (a secrets-manifest kind read from state, production only). A present secret is never put again, so replacing the widget needs a way to re-put it. Staging creates no widget: its pair is Cloudflare's public test pair, committed as staging's vars.
