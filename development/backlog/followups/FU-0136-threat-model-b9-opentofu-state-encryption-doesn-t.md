---
id: FU-136
picked_up_by: "Next change to `development/threat-model.md`"
status: "open"
---

Threat model B9: OpenTofu state encryption doesn't stop a writer with a root's R2 credential restoring an older state object (no R2 object versioning to tell); and decrypted state is readable from a `drift` run (FU-130).
