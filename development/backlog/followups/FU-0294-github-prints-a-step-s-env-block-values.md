---
id: FU-294
picked_up_by: "Stephen to decide, or OPS-0002's review"
status: "open"
---

GitHub prints a step's `env:` block, values included, at the top of the step's log, and only secrets are masked. So the gate job's log shows `POLYPHONY_UPSTREAM_OWNER_NAMES`' value, although the owner-name check itself never prints it. The name is public already (README, the repository's owner), and a secret can't be used, because the hygiene check refuses secrets in jobs a pull request reaches. Masking can't fix this: any step that holds the value in `env:` (or as an expression in `run:`) prints it before it runs. The real choice is to keep the plain name out of the variable, for example storing `<length>:<sha256 of the folded term>` per term and having the check hash sliding windows of that length; even that is cosmetic, because a hashed public name can be guessed.
