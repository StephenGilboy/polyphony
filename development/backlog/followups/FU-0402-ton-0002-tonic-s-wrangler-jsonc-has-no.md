---
id: FU-402
picked_up_by: "TON-0005"
status: "done (TON-0005 PR 3: CADENCE_ISSUER and the secrets.json row)"
---

TON-0002: Tonic's `wrangler.jsonc` has no `CADENCE_ISSUER: "{{mcp-url}}"` (CAD-0002's `var-placeholder` rule, #75, not merged when TON-0002 was built) and no `secrets.json` row for its claims verifying keys; add both with Cadence's binding to Tonic, minding FU-383 (a Motif verifier added after the claims pair exists means rotating it).
