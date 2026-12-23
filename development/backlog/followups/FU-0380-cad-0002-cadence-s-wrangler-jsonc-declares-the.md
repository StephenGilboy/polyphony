---
id: FU-380
picked_up_by: "CAD-0005"
status: "done (CAD-0005: `env.production` has no `MOTIF_ECHO`)"
---

CAD-0002: Cadence's `wrangler.jsonc` declares the `MOTIF_ECHO` service binding in every environment (the checker requires the same bindings at every level), so production's points at `polyphony-motif-echo-production`, which is never deployed (Echo is staging-only). Harmless while Cadence is staging-only too; drop it when Cadence goes to production.
