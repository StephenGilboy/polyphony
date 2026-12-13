---
id: FU-334
picked_up_by: "INFRA-0004's follow-up story, or CAD-0002"
status: "open"
---

MOT-0001 (FU-270): Wrangler's `secrets.required` makes `deploy` fail while a declared secret is missing, which would close the window in which a fresh Worker runs without its keys. The environments checker refuses the `secrets` key today; allow it (with a rule and a fixture), then declare `CADENCE_VERIFYING_KEYS` (and `CADENCE_ISSUER` if it becomes a secret) as required in every Motif. Echo refuses every call meanwhile.
