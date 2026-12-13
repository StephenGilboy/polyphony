---
id: FU-665
picked_up_by: "Its own fix PR, before the next production approval"
status: "open: this PR adds the parts; the bootstrap check that copies agree stays open"
---

INFRA-0004 (D-171): the first approved production run (49036175994, Dec 12) refused with "the plan changed since it was shown" for the same commit, minutes after `production-plan`, with nothing to say which input differed. Most likely a secret the bootstrap writes separately to the `production-plan` and `production` environments differs between them: `TF_STATE_PASSPHRASE` (the digest's key, which nothing else checks before production state exists) or the alert inputs. Print the digest in keyed parts (a key check and one fingerprint per change) in both jobs, so the two can be compared without values; later, have the bootstrap refuse copies that disagree.
