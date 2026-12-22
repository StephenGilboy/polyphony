---
group: "2026-12-22 Repertoire on production (REP-0010)"
---

### D-400 Production's Library config is a production-only secret, and needs private terms [PROPOSED 2026-12-22; written by REP-0010; applies D-347 and D-373]
- **Where it lives.** `POLYPHONY_REPERTOIRE_CONFIG` is a secret of the `production` environment, given to the `production` job only (never `production-plan`, `production-gate` or `drift`). Staging keeps its own. The Owner sets it from a file kept outside every checkout of the repository. OPS-0005 may also copy it, private terms included, into the recovery file sealed to the Owner's key; nowhere else.
- **Before the approval.** `production-plan`'s dry run judges a named stand-in (D-373) and says so. The real config is judged in the `production` job, after the approval and before anything is applied.
- **Private terms are required.** Production refuses an empty `private_terms` list, in the set script and in the deploy. Staging may have one, since it holds only synthetic Lessons.
- **What output may show.** A refusal names the member or position and the rule, never the value. Each term is masked before anything else prints.
*Why:* the repo and its logs are public, and the terms are the names the Library must never publish. `production-plan` runs without an approval, and a masked word there can drop the outputs the release needs (FU-638). An empty list would go live with no private-term check at all.
*Alternatives:* the real config in `production-plan` too (judged before the approval, at the price of the two problems above); the config in the repo with only the terms secret (two sources to keep in step); warn on an empty list instead of refusing (easy to miss on the first release).
