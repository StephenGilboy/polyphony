---
id: FU-778
picked_up_by: "A fix PR"
status: "open"
---

Dec 19 architecture review: the same slip happened for Tonic (FU-402) and now for Antiphon and Fugue (FU-776, FU-777): a held Worker's config can lack its issuer var or verifying-keys row and nothing notices until it leaves `held.json`. Make the config guard's `var-placeholder` rule (and the secrets-row check) apply to held Workers too, so a Motif can't come off `held.json` without them.
